import { APICallError, jsonSchema, RetryError, stepCountIs, streamText, tool, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import { z } from "zod";
import type { AgentEvent, OrthexTool, ToolContext, ToolResult, View } from "./events";
import { needsAsk, type PermissionGate, type PermissionMode } from "./permissions";

/**
 * The agent loop with no Node imports, so the browser can run it too (packages/core/src/browser). It gets its tools
 * from a Toolset: the CLI passes the Node file and shell tools (agent.ts), the browser passes in-memory tools.
 */
export interface Toolset {
  /** The tools a view offers. */
  forView(view: View): OrthexTool[];
  /** A path as the user should see it (workspace-relative), or the input when it cannot be resolved. */
  relPath(root: string, p: string): string;
}

export const DEFAULT_MAX_STEPS = 50;

type DoneEvent = AgentEvent & { type: "done" };

export interface RunTurnOptions {
  model: LanguageModel;
  system: string;
  messages: ModelMessage[];
  view: View;
  /** Read at every tool call, so a stricter mode set mid-turn (e.g. /mode ask) applies to the next call. */
  getMode: () => PermissionMode;
  root: string;
  gate: PermissionGate;
  /** Capped (remote) turn: stored "always" allowances are ignored and "always" answers are not stored. */
  capped?: boolean;
  emit: (e: AgentEvent) => void;
  signal: AbortSignal;
  maxSteps?: number;
  /** Exact secret values (configured API keys) removed from any error text. */
  secrets?: readonly string[];
}

const ALL_VIEWS: View[] = ["read", "code", "review"];

/** Every tool any view offers, registered once so a disallowed call gets a clear answer. */
function allTools(toolset: Toolset): OrthexTool[] {
  const byName = new Map<string, OrthexTool>();
  for (const v of ALL_VIEWS) for (const t of toolset.forView(v)) byName.set(t.name, t);
  return [...byName.values()];
}

const shorten = (s: string, n = 40): string => (s.length > n ? `${s.slice(0, n)}…` : s);

const asGiven = (_root: string, p: string): string => p;

/** What a tool call is about to do, shown in tool_start before any permission prompt or run. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function intentSummary(name: string, input: any, root: string, relPath: Toolset["relPath"] = asGiven): string {
  switch (name) {
    case "read_file":
      return `read ${relPath(root, input.path)}`;
    case "list_files":
      return `list ${input.pattern ?? "**/*"}`;
    case "search":
      return `search ${input.pattern}`;
    case "git_diff":
      return "git diff";
    case "edit_file":
      return `edit ${relPath(root, input.path)}`;
    case "write_file":
      return `write ${relPath(root, input.path)}`;
    case "run_command":
      return `run ${shorten(String(input.command).replace(/\s+/g, " ").trim())}`;
    default:
      return name;
  }
}

const KEY_PATTERN = /sk-[A-Za-z0-9_-]{8,}/g;

/** Removes sk-… keys and every exact secret given (any provider's configured key). */
export function redactKeys(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[key]");
  return out.replace(KEY_PATTERN, "[key]");
}

/** Turns a provider failure into a user-facing message. Never returns the raw error. */
export function describeModelError(err: unknown, secrets: readonly string[] = []): string {
  const cause = RetryError.isInstance(err) ? err.lastError : err;
  if (APICallError.isInstance(cause)) {
    const status = cause.statusCode;
    if (status === 401 || status === 403) {
      return `Provider rejected the API key (${status}). Check it with /key in the app or \`orthex config set-key <provider>\`.`;
    }
    if (status === 429) return "Rate limited by the provider (429). Try again shortly.";
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  return `Model call failed: ${redactKeys(message, secrets)}`;
}

export async function runTurnWith(o: RunTurnOptions & { toolset: Toolset }): Promise<{ messages: ModelMessage[]; reason: DoneEvent }> {
  const maxSteps = o.maxSteps ?? DEFAULT_MAX_STEPS;
  const allowed = new Set(o.toolset.forView(o.view).map((t) => t.name));
  const ctx: ToolContext = { root: o.root, signal: o.signal };

  // Set once `done` is emitted; no tool event may follow it.
  let closed = false;
  const inFlight = new Set<Promise<unknown>>();

  const finish = (reason: DoneEvent["reason"], messages: ModelMessage[] = []) => {
    closed = true;
    const done: DoneEvent = { type: "done", reason };
    o.emit(done);
    return { messages, reason: done };
  };

  const onAbort = () => o.gate.cancelAll();
  if (o.signal.aborted) return finish("interrupted");
  o.signal.addEventListener("abort", onAbort);

  const start = (id: string, name: string, summary: string) => {
    if (!closed) o.emit({ type: "tool_start", id, name, summary });
  };
  const interrupted = (name: string): ToolResult => ({
    ok: false,
    output: "Interrupted by the user.",
    summary: `${name} interrupted`,
  });

  /** Emits tool_start (with the call's intent) before anything else happens to the call. */
  const execute = async (t: OrthexTool, raw: unknown, id: string): Promise<ToolResult> => {
    if (!allowed.has(t.name)) {
      start(id, t.name, t.name);
      return { ok: false, output: `Tool ${t.name} is not available in the ${o.view} view.`, summary: `${t.name} not available` };
    }
    const parsed = t.input.safeParse(raw);
    if (!parsed.success) {
      start(id, t.name, t.name);
      return { ok: false, output: `Invalid input for ${t.name}: ${z.prettifyError(parsed.error)}`, summary: `${t.name} invalid input` };
    }
    const input = parsed.data;
    start(id, t.name, intentSummary(t.name, input, o.root, o.toolset.relPath));
    if (t.kind !== "read") {
      // Fail closed: without prepare there is nothing to show the user, so it can never be approved.
      if (!t.prepare) return { ok: false, output: `Tool ${t.name} cannot be approved.`, summary: `${t.name} cannot be approved` };
      const prep = await t.prepare(input, ctx);
      if ("ok" in prep) return prep;
      // An abort that landed during prepare must not open a permission request nothing will answer.
      if (o.signal.aborted) return interrupted(t.name);
      const mode = o.getMode();
      if (needsAsk(mode, t.kind, prep.detail)) {
        const answer = await o.gate.request(t.name, prep.detail, mode, t.kind, { allowAlways: !o.capped });
        if (o.signal.aborted) return interrupted(t.name);
        if (answer === "no") return { ok: false, output: `User declined ${t.name}.`, summary: `${t.name} declined` };
      }
    }
    if (o.signal.aborted) return interrupted(t.name);
    return t.run(input, ctx);
  };

  const tools: ToolSet = {};
  for (const t of allTools(o.toolset)) {
    tools[t.name] = tool({
      description: t.description,
      // Input is validated by the loop itself (parsed once, then reused for prepare/ask/run).
      inputSchema: jsonSchema(z.toJSONSchema(t.input, { io: "input" }) as Parameters<typeof jsonSchema>[0]),
      execute: async (raw: unknown, { toolCallId }) => {
        const pending = execute(t, raw, toolCallId);
        inFlight.add(pending);
        let r: ToolResult;
        try {
          r = await pending;
        } catch (err) {
          r = { ok: false, output: `Tool ${t.name} failed: ${redactKeys(err instanceof Error ? err.message : String(err), o.secrets)}`, summary: `${t.name} failed` };
        } finally {
          inFlight.delete(pending);
        }
        if (!closed) o.emit({ type: "tool_end", id: toolCallId, ok: r.ok, summary: r.summary });
        return r.output;
      },
    });
  }

  let failure: unknown;
  let steps = 0;
  let lastFinish: string | undefined;
  // Response messages of every step that completed (accumulated by the SDK per step).
  let completed: ModelMessage[] = [];
  try {
    const result = streamText({
      model: o.model,
      system: o.system,
      messages: o.messages,
      tools,
      stopWhen: stepCountIs(maxSteps),
      abortSignal: o.signal,
      onError: () => {},
      onStepFinish: (step) => {
        completed = step.response.messages;
      },
    });
    for await (const part of result.fullStream) {
      if (o.signal.aborted) break;
      if (part.type === "text-delta") o.emit({ type: "text", delta: part.text });
      else if (part.type === "finish-step") {
        steps++;
        lastFinish = part.finishReason;
      } else if (part.type === "error") {
        failure = part.error;
        break;
      }
    }
    if (o.signal.aborted) {
      await Promise.allSettled(inFlight);
      return finish("interrupted", completed);
    }
    if (failure !== undefined) {
      o.emit({ type: "error", message: describeModelError(failure, o.secrets) });
      return finish("error", completed);
    }
    const { messages } = await result.response;
    return finish(steps >= maxSteps && lastFinish === "tool-calls" ? "max_steps" : "stop", messages);
  } catch (err) {
    if (o.signal.aborted) {
      await Promise.allSettled(inFlight);
      return finish("interrupted", completed);
    }
    o.emit({ type: "error", message: describeModelError(err, o.secrets) });
    return finish("error", completed);
  } finally {
    o.signal.removeEventListener("abort", onAbort);
  }
}
