import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  checkGate,
  ensureInstance,
  folderKey,
  isHomeOrRoot,
  listInstances,
  loadConfig,
  OrthexRemote,
  readDesktopFile,
  resolveCwd,
  resolveKey,
  TurnCollector,
  type CoreState,
  type DoneReason,
  type TaskResult,
} from "@orthex/core";
import open from "open";
import { z } from "zod";
import { version } from "../package.json";
import { DESKTOP_WAIT_MS, desktopExe, launchDesktop } from "./desktop-launch";
import { startLocal } from "./launch";
import { startupWarnings } from "./warnings";

export const LOCKED_TEXT = "Orthex is locked. Run orthex login.";
export const BUSY_TEXT = "Orthex is busy with another task. Try again when it finishes.";
export const CWD_ERROR = "cwd must be an absolute path to an existing folder.";
export const HOME_OR_ROOT_ERROR = "Refusing to start Orthex in your home folder or a drive root. Pass the project folder as cwd.";
/** orthex_status shows at most this many characters of the last task. */
export const LAST_TASK_MAX = 10_000;
const HEARTBEAT_MS = 10_000;
const DEFAULT_PERMISSION_TIMEOUT_MS = 120_000;
const PROGRESS_FLUSH_MS = 50;
/** How long shutdown waits for interrupted turns to report done before closing the connections. */
const SHUTDOWN_WAIT_MS = 3000;

export const waitingText = (tool: string, summary: string): string =>
  `Waiting for your permission in the Orthex window (${tool}: ${summary}). The task keeps running; call orthex_status to see the result.`;

type Done = Extract<TaskResult, { kind: "done" }>;

const STOPPED: Partial<Record<DoneReason, (error?: string) => string>> = {
  max_steps: () => "Stopped: step limit reached.",
  error: (error) => `Stopped: ${error ?? "error"}`,
  interrupted: () => "Stopped: interrupted.",
};

/** The text of a finished task: a Stopped line when it did not end normally, the reply, then non-empty sections. */
export function formatDone(r: Omit<Done, "kind">, error?: string): string {
  const head = [STOPPED[r.reason]?.(error), r.text.trim()].filter(Boolean).join("\n");
  const tail: string[] = [];
  if (r.changed.length) tail.push("Files changed:", ...r.changed.map((p) => `- ${p}`));
  if (r.commands.length) tail.push("Commands run:", ...r.commands.map((c) => `- ${c.summary}`));
  if (r.sessionId) tail.push(`Session: ${r.sessionId}`);
  return [head, tail.join("\n")].filter(Boolean).join("\n\n");
}

/** "0x12...abcd": the wallet is public, but a short form is enough to recognise it. */
const shortWallet = (w: string): string => (w.length > 10 ? `${w.slice(0, 4)}...${w.slice(-4)}` : w);

/** Positive integer from the environment, else the fallback (after `onInvalid` when the variable is set but invalid). */
function envMs(name: string, fallback: number, onInvalid?: () => void): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (Number.isSafeInteger(n) && n > 0) return n;
  onInvalid?.();
  return fallback;
}

/** `text`, or its first `max` characters followed by "[…truncated]". */
export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}[…truncated]` : text;
}

type Handle = Awaited<ReturnType<typeof ensureInstance>>;
type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
/** A turn this process started that may still run in a core. */
type OwnTurn = { stop(): void; ended: Promise<unknown> };

const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });
const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface McpIo {
  stdin: NodeJS.ReadableStream;
  stdout: NodeJS.WritableStream;
  /** Notices and logs. Never the server token, API keys or JWTs. */
  stderr: NodeJS.WritableStream;
  /** Default folder for orthex_task (the MCP server's own cwd). */
  cwd: string;
  /** The built UI served by a core this process starts. */
  uiDir: string;
}

/**
 * `orthex mcp`: an MCP server on stdio with the tools orthex_task and orthex_status. stdout carries only MCP
 * frames. With no Orthex running for a folder it opens the desktop app when installed (else it starts a core of its
 * own). Resolves once stdin ends (or on SIGINT/SIGTERM), after interrupting the turns it started, closing every
 * connection and any core it started (never the desktop app's).
 */
export async function runMcp(io: McpIo): Promise<void> {
  const { stderr } = io;
  const permissionTimeoutMs = envMs("ORTHEX_MCP_PERMISSION_TIMEOUT_MS", DEFAULT_PERMISSION_TIMEOUT_MS, () =>
    stderr.write(
      `orthex mcp: ORTHEX_MCP_PERMISSION_TIMEOUT_MS must be a positive number of milliseconds; using ${DEFAULT_PERMISSION_TIMEOUT_MS}.
`,
    ),
  );
  // Internal, for tests only.
  const heartbeatMs = envMs("ORTHEX_MCP_HEARTBEAT_MS", HEARTBEAT_MS);
  // Internal, for tests only: how long to wait for the desktop app to open a folder.
  const desktopWaitMs = envMs("ORTHEX_DESKTOP_WAIT_MS", DESKTOP_WAIT_MS);
  const noDesktop = process.env.ORTHEX_NO_DESKTOP === "1";
  const noOpen = process.env.ORTHEX_NO_OPEN === "1";
  const defaultCwd = resolveCwd(io.cwd);

  /** One connection per folder (by folderKey) for the life of the process. */
  const handles = new Map<string, Promise<Handle>>();
  const connected = new Map<string, Handle>();
  const running = new Set<string>();
  const ownTurns = new Set<OwnTurn>();
  let lastTask: string | undefined;

  const openBrowser = (url: string): void => {
    if (noOpen) return;
    open(url).catch(() => stderr.write("orthex mcp: could not open a browser.\n"));
  };

  const handleFor = (cwd: string): Promise<Handle> => {
    const k = folderKey(cwd);
    let h = handles.get(k);
    if (!h) {
      h = ensureInstance({
        cwd,
        openBrowser,
        // Nothing runs for the folder: open it in the desktop app when installed. Its core is not owned here.
        openDesktop: async () => {
          // Attaching to a Orthex the user started there is fine; starting one there is not.
          if (isHomeOrRoot(cwd)) throw new Error(HOME_OR_ROOT_ERROR);
          const desktopFile = readDesktopFile();
          if (noDesktop || !desktopExe(desktopFile)) return undefined;
          const r = await launchDesktop({ cwd, desktopFile, waitMs: desktopWaitMs });
          if (!r.ok) {
            stderr.write(`Could not open Orthex desktop (${r.reason}); using a browser tab.\n`);
            return undefined;
          }
          stderr.write(`Opened Orthex desktop for ${cwd}.\n`);
          return r.instance;
        },
        startLocal: async () => {
          // Already refused in openDesktop; kept so this path never starts a core there on its own.
          if (isHomeOrRoot(cwd)) throw new Error(HOME_OR_ROOT_ERROR);
          const local = await startLocal({ cwd, config: loadConfig(), uiDir: io.uiDir });
          const state = local.core.state();
          if (state.gate.dev) stderr.write("DEV GATE\n");
          for (const w of startupWarnings(cwd, state.mode)) stderr.write(w + "\n");
          stderr.write(`Orthex started for ${cwd} on port ${local.port}.\n`);
          return local;
        },
      }).then((handle) => {
        connected.set(k, handle);
        return handle;
      });
      handles.set(k, h);
      // A failed attach is retried on the next call.
      h.catch(() => handles.delete(k));
    }
    return h;
  };

  const drop = async (cwd: string): Promise<void> => {
    const k = folderKey(cwd);
    const h = connected.get(k);
    handles.delete(k);
    connected.delete(k);
    await h?.close().catch(() => {});
  };

  /**
   * A task that returned `waiting` keeps running in the core: follow it to its `done`, then its result becomes the
   * "Last task" of orthex_status (unless a newer task replaced it).
   */
  const followTurn = (remote: OrthexRemote, turn: TurnCollector, sessionId: string, shown: string): void => {
    let off = (): void => {};
    const ended = new Promise<void>((resolve) => {
      off = remote.onEvent((e) => {
        turn.feed(e);
        if (e.type !== "done") return;
        off();
        ownTurns.delete(own);
        if (lastTask === shown) {
          lastTask = formatDone({ reason: e.reason, text: turn.text, changed: turn.changed, commands: turn.commands, sessionId }, turn.error);
        }
        resolve();
      });
    });
    const own: OwnTurn = { stop: () => remote.interrupt(), ended };
    ownTurns.add(own);
  };

  const server = new McpServer({ name: "orthex", version });

  server.registerTool(
    "orthex_task",
    {
      description:
        "Delegate a coding task to Orthex, a local AI coding agent working in a project folder. Depending on the permission " +
        "mode set in Orthex, edits and commands may wait for approval in the Orthex window (never more than auto-edit). " +
        "Returns Orthex's reply, the files changed and the commands run.",
      inputSchema: {
        prompt: z.string().min(1).max(20_000).describe("What Orthex should do."),
        cwd: z.string().optional().describe("Absolute path of the project folder. Default: the folder the MCP server runs in."),
      },
    },
    async ({ prompt, cwd: given }, extra): Promise<ToolResult> => {
      const cwd = given === undefined ? defaultCwd : resolveCwd(given);
      if (!cwd) return fail(CWD_ERROR);
      if (!(await checkGate()).ok) return fail(LOCKED_TEXT);
      const k = folderKey(cwd);
      if (running.has(k)) return fail(BUSY_TEXT);
      running.add(k);

      const progressToken = extra._meta?.progressToken;
      let progress = 0;
      // Sent one after another, and flushed before the result: the client drops progress that arrives after it.
      let sent: Promise<void> = Promise.resolve();
      const notify = (message: string): void => {
        if (progressToken === undefined) return;
        const params = { progressToken, progress: ++progress, message };
        sent = sent.then(() => extra.sendNotification({ method: "notifications/progress", params })).catch(() => {});
      };
      const heartbeat = progressToken === undefined ? undefined : setInterval(() => notify("Orthex is working…"), heartbeatMs);

      const turn = new TurnCollector();
      // Aborted by the client's cancel, or by shutdown when the client goes away.
      const stop = new AbortController();
      let own: OwnTurn | undefined;
      let handle: Handle;
      let result: TaskResult;
      try {
        try {
          handle = await handleFor(cwd);
        } catch (err) {
          return fail(err instanceof Error ? err.message : String(err));
        }
        const task = handle.remote.runTask(prompt, {
          maxMode: "auto-edit",
          permissionTimeoutMs,
          signal: AbortSignal.any([extra.signal, stop.signal]),
          onEvent: (e) => {
            turn.feed(e);
            if (e.type === "tool_start" || e.type === "tool_end") notify(e.summary);
          },
        });
        own = { stop: () => stop.abort(), ended: task };
        ownTurns.add(own);
        result = await task;
        if (result.kind === "waiting") {
          // Subscribe before anything else awaits, so no event of the still running turn is missed.
          lastTask = waitingText(result.tool, result.summary);
          followTurn(handle.remote, turn, handle.remote.state().sessionId, lastTask);
        }
      } finally {
        if (own) ownTurns.delete(own);
        clearInterval(heartbeat);
        running.delete(k);
        if (progress > 0) {
          await sent;
          // Best effort, for the TypeScript SDK client: it handles notifications a microtask later than responses, so
          // a progress frame read in the same chunk as the result is dropped. A short pause lets the last one arrive first.
          await delay(PROGRESS_FLUSH_MS);
        }
      }

      switch (result.kind) {
        case "done":
          if (result.reason === "locked") return fail(LOCKED_TEXT);
          lastTask = formatDone(result, turn.error);
          // The model call failed: an error for the host. Interrupted and step-limit turns are results.
          return result.reason === "error" ? fail(lastTask) : ok(lastTask);
        case "waiting":
          return ok(waitingText(result.tool, result.summary));
        case "busy":
          return fail(BUSY_TEXT);
        case "error":
          // The connection is gone or unusable: reconnect on the next call (a core this process started stays up).
          if (!handle.started) await drop(cwd);
          return fail(result.message);
      }
    },
  );

  const probe = async (port: number, token: string): Promise<CoreState | undefined> => {
    try {
      const r = await OrthexRemote.connect({ port, token, timeoutMs: 2000 });
      const state = r.state();
      await r.close();
      return state;
    } catch {
      return undefined;
    }
  };

  server.registerTool(
    "orthex_status",
    { description: "Orthex's login, model, permission mode, running instances and the result of the last task." },
    async (): Promise<ToolResult> => {
      const gate = await checkGate();
      const login = !gate.ok ? "LOCKED" : gate.dev ? "DEV" : `HOLDER ${shortWallet(gate.wallet)}`;
      const own = defaultCwd ? connected.get(folderKey(defaultCwd))?.remote.state() : undefined;
      let model: string;
      let mode: string;
      if (own) {
        model = `${own.provider}/${own.model} (${own.keySet ? "key set" : "no key"})`;
        mode = own.mode;
      } else {
        const c = loadConfig();
        const keySet = Boolean(process.env.ORTHEX_FAKE_MODEL) || resolveKey(c) !== undefined;
        model = `${c.provider}/${c.model} (${keySet ? "key set" : "no key"})`;
        mode = c.mode;
      }
      const lines = [`Login: ${login}`, `Model: ${model}`, `Mode: ${mode}`];
      const instances = listInstances();
      if (!instances.length) lines.push("Instances: none");
      const states = await Promise.all(
        instances.map((i) => connected.get(folderKey(i.cwd))?.remote.state() ?? probe(i.port, i.token)),
      );
      instances.forEach((i, n) => {
        const s = states[n];
        lines.push(`Instances: ${i.cwd} (${s ? (s.busy ? "busy" : "idle") : "not responding"})`);
      });
      if (lastTask) lines.push(`Last task: ${clip(lastTask, LAST_TASK_MAX)}`);
      return ok(lines.join("\n"));
    },
  );

  const transport = new StdioServerTransport(io.stdin as NodeJS.ReadStream, io.stdout as NodeJS.WriteStream);
  await server.connect(transport);

  const signals = ["SIGINT", "SIGTERM", "SIGHUP", ...(process.platform === "win32" ? ["SIGBREAK"] : [])] as NodeJS.Signals[];
  let onSignal = (): void => {};
  await new Promise<void>((resolve) => {
    onSignal = resolve;
    io.stdin.once("end", resolve);
    io.stdin.once("close", resolve);
    for (const s of signals) process.on(s, onSignal);
  });
  for (const s of signals) process.off(s, onSignal);

  // The client is gone: no result can reach it. Closing the server aborts in-flight requests; turns this process
  // started (also ones left `waiting`, on attached instances too) are interrupted and given a moment to end.
  await server.close().catch(() => {});
  const turns = [...ownTurns];
  for (const t of turns) t.stop();
  await Promise.race([Promise.all(turns.map((t) => t.ended.catch(() => {}))), delay(SHUTDOWN_WAIT_MS)]);
  await Promise.all([...handles.values()].map(async (h) => (await h.catch(() => undefined))?.close().catch(() => {})));
}
