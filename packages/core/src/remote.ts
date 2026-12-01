import WebSocket from "ws";
import { BusyError } from "./core";
import type { AgentEvent, CoreState, LoginEvent } from "./events";
import { findInstance, removeInstance } from "./instances";
import type { PermissionAnswer, PermissionMode } from "./permissions";

export type DoneReason = Extract<AgentEvent, { type: "done" }>["reason"];

export type TaskResult =
  | {
      kind: "done";
      reason: DoneReason;
      /** The concatenated text deltas of the turn. */
      text: string;
      /** Workspace-relative paths written by ok edit_file/write_file calls, deduped, in first-change order. */
      changed: string[];
      commands: { summary: string; ok: boolean }[];
      sessionId: string;
    }
  /** A permission request stayed unanswered: the turn is still running in the core (see runTask). */
  | { kind: "waiting"; tool: string; summary: string }
  | { kind: "busy" }
  | { kind: "error"; message: string };

export interface RunTaskOptions {
  maxMode: PermissionMode;
  /** How long one permission request may stay unanswered before the task ends `waiting` (default 120 s). */
  permissionTimeoutMs?: number;
  /** Every event of this task's turn, from its `user` event to its `done`. */
  onEvent?: (e: AgentEvent) => void;
  /** Abort sends `interrupt` once the turn has started and ends with that turn's `done`. */
  signal?: AbortSignal;
}

type Hello = { type: "hello"; state: CoreState };
type ServerMessage =
  | Hello
  | { type: "event"; event: AgentEvent }
  | { type: "state"; state: CoreState }
  | { type: "sessions" }
  | { type: "error"; message: string };

/**
 * Why a connect failed. `refused` (nothing listens on the port) and `rejected` (an HTTP answer instead of the
 * upgrade, e.g. 401 for a token from another launch) mean the registered server is gone; `timeout` and `closed`
 * mean something is there but did not finish the handshake (a busy or shutting-down Orthex).
 */
export type ConnectFailure = "refused" | "rejected" | "timeout" | "closed";

/** A failed OrthexRemote.connect. Carries the errno code or HTTP status, never the token. */
export class ConnectError extends Error {
  readonly code?: string;
  readonly status?: number;
  constructor(
    message: string,
    readonly reason: ConnectFailure,
    extra: { code?: string; status?: number } = {},
  ) {
    super(message);
    this.name = "ConnectError";
    this.code = extra.code;
    this.status = extra.status;
  }
}

export const NOT_RESPONDING_MESSAGE = "Orthex for this folder is running but not responding. Try again in a moment.";

const BUSY_MESSAGE = new BusyError().message;
const LOST = "Lost connection to Orthex.";

const parse = (data: WebSocket.RawData): ServerMessage | undefined => {
  try {
    const m = JSON.parse(String(data)) as unknown;
    return typeof m === "object" && m !== null && typeof (m as { type?: unknown }).type === "string" ? (m as ServerMessage) : undefined;
  } catch {
    return undefined;
  }
};

/** Calls every listener; a throwing listener never stops the others. */
function emitAll<T>(fns: Set<(v: T) => void>, v: T): void {
  for (const fn of [...fns]) {
    try {
      fn(v);
    } catch {
      // a caller's listener failing is not the connection's problem
    }
  }
}

/** "edit src/a.ts (+1 −2)" → "src/a.ts" (the tool_end summary of an ok edit_file/write_file). */
const EDIT_SUMMARY = /^(?:edit|write) (.+) \(\+\d+ −\d+\)$/u;

/**
 * Collects a turn's outcome from its events: the reply text, the files written by ok edit_file/write_file calls
 * (workspace-relative, deduped, in first-change order), the run_command calls, and the last error message.
 */
export class TurnCollector {
  text = "";
  readonly changed: string[] = [];
  readonly commands: { summary: string; ok: boolean }[] = [];
  error: string | undefined;
  private readonly calls = new Map<string, { name: string; intent: string }>();

  feed(e: AgentEvent): void {
    switch (e.type) {
      case "text":
        this.text += e.delta;
        return;
      case "error":
        this.error = e.message;
        return;
      case "tool_start":
        this.calls.set(e.id, { name: e.name, intent: e.summary });
        return;
      case "tool_end": {
        const call = this.calls.get(e.id);
        if (call?.name === "run_command") this.commands.push({ summary: e.summary, ok: e.ok });
        if ((call?.name === "edit_file" || call?.name === "write_file") && e.ok) {
          const p = EDIT_SUMMARY.exec(e.summary)?.[1] ?? call.intent.replace(/^(?:edit|write) /, "");
          if (!this.changed.includes(p)) this.changed.push(p);
        }
        return;
      }
    }
  }
}

/**
 * A Node WebSocket client for a running Orthex core (the local `orthex` server), used by remote callers such as
 * the MCP server. It never holds an API key: the core does the work, this only sends prompts and answers and
 * reads the event stream.
 */
export class OrthexRemote {
  private current: CoreState;
  private closed = false;
  private taskRunning = false;
  private readonly eventFns = new Set<(e: AgentEvent) => void>();
  private readonly loginFns = new Set<(e: LoginEvent) => void>();
  private readonly errorFns = new Set<(message: string) => void>();
  private readonly closeFns = new Set<() => void>();

  private constructor(
    private readonly ws: WebSocket,
    hello: Hello,
  ) {
    this.current = hello.state;
    ws.on("message", (data) => this.onMessage(parse(data)));
    ws.on("close", () => {
      this.closed = true;
      emitAll(this.closeFns, undefined);
    });
  }

  /** Connects to `ws://127.0.0.1:<port>/ws` and resolves after the first `hello`. Errors never contain the token. */
  static connect(o: { port: number; token: string; timeoutMs?: number }): Promise<OrthexRemote> {
    const where = `Orthex on port ${o.port}`;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${o.port}/ws?token=${encodeURIComponent(o.token)}`, {
        headers: { origin: `http://127.0.0.1:${o.port}` },
      });
      // Late errors (after a failed handshake or a close) must never crash the process.
      ws.on("error", () => {});
      let settled = false;
      const done = (): void => {
        settled = true;
        clearTimeout(timer);
        ws.off("message", onFirst);
        ws.off("close", onClose);
        ws.off("error", onError);
        ws.off("unexpected-response", onResponse);
      };
      const fail = (message: string, reason: ConnectFailure, extra: { code?: string; status?: number } = {}): void => {
        if (settled) return;
        done();
        ws.terminate();
        reject(new ConnectError(message, reason, extra));
      };
      const timer = setTimeout(() => fail(`Timed out connecting to ${where}.`, "timeout"), o.timeoutMs ?? 5000);
      const onError = (err: Error): void => {
        const code = (err as NodeJS.ErrnoException).code;
        // Nothing listens on the port: the server is gone. Any other socket error came from something that is there.
        fail(`Could not connect to ${where}${code ? ` (${code})` : ""}.`, code === "ECONNREFUSED" ? "refused" : "closed", { code });
      };
      const onClose = (): void => fail(`${where} closed the connection.`, "closed");
      const onFirst = (data: WebSocket.RawData): void => {
        const msg = parse(data);
        if (settled || msg?.type !== "hello") return;
        done();
        resolve(new OrthexRemote(ws, msg));
      };
      const onResponse = (_req: unknown, res: import("node:http").IncomingMessage): void => {
        res.resume();
        fail(`${where} refused the connection (HTTP ${res.statusCode}).`, "rejected", { status: res.statusCode });
      };
      ws.on("unexpected-response", onResponse);
      ws.on("error", onError);
      ws.on("close", onClose);
      ws.on("message", onFirst);
    });
  }

  private onMessage(msg: ServerMessage | undefined): void {
    if (!msg) return;
    switch (msg.type) {
      case "hello":
      case "state":
        this.current = msg.state;
        return;
      case "event":
        if (msg.event.type === "login") emitAll(this.loginFns, msg.event);
        else emitAll(this.eventFns, msg.event);
        return;
      case "error":
        emitAll(this.errorFns, msg.message);
        return;
    }
  }

  private send(msg: unknown): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** The core state from the last `hello` or `state` message. */
  state(): CoreState {
    return this.current;
  }

  /** Turn events of every turn (login events go to onLogin). Returns the unsubscribe fn. */
  onEvent(fn: (e: AgentEvent) => void): () => void {
    this.eventFns.add(fn);
    return () => this.eventFns.delete(fn);
  }

  onLogin(fn: (e: LoginEvent) => void): () => void {
    this.loginFns.add(fn);
    return () => this.loginFns.delete(fn);
  }

  prompt(text: string, maxMode?: PermissionMode): void {
    this.send({ type: "prompt", text, ...(maxMode && { maxMode }) });
  }

  answer(id: string, a: PermissionAnswer): void {
    this.send({ type: "permission", id, answer: a });
  }

  interrupt(): void {
    this.send({ type: "interrupt" });
  }

  /** Closes the socket; resolves once it is closed. */
  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(() => this.ws.terminate(), 1000);
      this.ws.once("close", () => {
        clearTimeout(t);
        resolve();
      });
      this.ws.close();
    });
  }

  /**
   * Runs one prompt as a task and resolves with its outcome. Only events after this task's own `user` event
   * count; events of a turn that was already running are ignored.
   *
   * - `busy`: the core refused the prompt because another turn is running.
   * - `waiting`: a permission request stayed unanswered for `permissionTimeoutMs`. The turn keeps running in the
   *   core (never auto-approved); its result only reaches callers that keep this remote open and listen.
   * - `error`: the connection was lost, or the server rejected the prompt.
   * One task at a time per remote.
   */
  runTask(text: string, o: RunTaskOptions): Promise<TaskResult> {
    if (o.signal?.aborted) {
      return Promise.resolve({ kind: "done", reason: "interrupted", text: "", changed: [], commands: [], sessionId: this.current.sessionId });
    }
    if (this.closed) return Promise.resolve({ kind: "error", message: LOST });
    if (this.taskRunning) return Promise.resolve({ kind: "error", message: "Another task is already running on this connection." });
    this.taskRunning = true;
    const permissionTimeoutMs = o.permissionTimeoutMs ?? 120_000;

    return new Promise<TaskResult>((resolve) => {
      let started = false;
      let sessionId = "";
      const turn = new TurnCollector();
      const timers = new Map<string, NodeJS.Timeout>();
      const offs: Array<() => void> = [];
      let settled = false;

      const finish = (r: TaskResult): void => {
        if (settled) return;
        settled = true;
        for (const off of offs.splice(0)) off();
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
        this.taskRunning = false;
        resolve(r);
      };

      const onAbort = (): void => {
        // Before our own `user` event there is nothing of ours to interrupt (it could be someone else's turn).
        if (started) this.interrupt();
      };

      const onEvent = (e: AgentEvent): void => {
        if (!started) {
          if (e.type !== "user" || e.text !== text) return;
          started = true;
          sessionId = this.current.sessionId;
          if (o.signal?.aborted) this.interrupt();
        }
        try {
          o.onEvent?.(e);
        } catch {
          // a caller's listener failing must not end the task
        }
        turn.feed(e);
        switch (e.type) {
          case "permission": {
            const summary = e.detail.kind === "command" ? e.detail.command : e.detail.path;
            timers.set(
              e.id,
              setTimeout(() => finish({ kind: "waiting", tool: e.tool, summary }), permissionTimeoutMs),
            );
            return;
          }
          case "permission_resolved":
            clearTimeout(timers.get(e.id));
            timers.delete(e.id);
            return;
          case "done":
            finish({ kind: "done", reason: e.reason, text: turn.text, changed: [...turn.changed], commands: [...turn.commands], sessionId });
            return;
        }
      };

      const onError = (message: string): void => {
        // Errors on this socket answer messages it sent. Any error before this task's `user` event is taken as the
        // prompt's rejection, so callers must not send other messages on this remote while a task is starting.
        if (started) return;
        finish(message === BUSY_MESSAGE ? { kind: "busy" } : { kind: "error", message });
      };

      offs.push(this.onEvent(onEvent));
      this.errorFns.add(onError);
      offs.push(() => this.errorFns.delete(onError));
      const onClose = (): void => finish({ kind: "error", message: LOST });
      this.closeFns.add(onClose);
      offs.push(() => this.closeFns.delete(onClose));
      if (o.signal) {
        const signal = o.signal;
        signal.addEventListener("abort", onAbort);
        offs.push(() => signal.removeEventListener("abort", onAbort));
      }

      // Listeners are in place before the prompt goes out.
      this.prompt(text, o.maxMode);
    });
  }
}

/**
 * Attaches to the running Orthex instance for `cwd`, or starts one. A registered instance that is gone (connection
 * refused, or an HTTP rejection such as 401 after pid reuse) has its instance file removed and a local core is
 * started instead. One that times out or drops the handshake is alive but busy: it is retried once with a longer
 * timeout, then this throws NOT_RESPONDING_MESSAGE without starting a second core. Before starting one,
 * `openDesktop` (when given) may open the folder in another process, such as the desktop app, and return its
 * instance: that core is attached to, never owned. `openBrowser` is called once, only when a local core was started.
 * `url` carries the server token: never show it in tool results or logs. `close()` closes the connection and, when
 * this call started the core, the local server too.
 */
export async function ensureInstance(o: {
  cwd: string;
  openBrowser: (url: string) => void;
  startLocal: () => Promise<{ port: number; token: string; url: string; close(): Promise<void> }>;
  /** Tried before `startLocal`: the port and token of a core another process started for `cwd`, or undefined. */
  openDesktop?: () => Promise<{ port: number; token: string } | undefined>;
  /** First attach attempt (default 5 s) and the one retry when a registered server does not answer (default 15 s). */
  connectTimeoutMs?: number;
  retryTimeoutMs?: number;
}): Promise<{ remote: OrthexRemote; started: boolean; url: string; close(): Promise<void> }> {
  const attached = (remote: OrthexRemote, at: { port: number; token: string }) => ({
    remote,
    started: false,
    url: `http://127.0.0.1:${at.port}/?token=${at.token}`,
    close: () => remote.close(),
  });
  const found = findInstance(o.cwd);
  if (found) {
    const attach = async (timeoutMs: number) =>
      attached(await OrthexRemote.connect({ port: found.port, token: found.token, timeoutMs }), found);
    const isGone = (err: unknown): boolean =>
      err instanceof ConnectError && (err.reason === "refused" || err.reason === "rejected");
    try {
      return await attach(o.connectTimeoutMs ?? 5000);
    } catch (err) {
      if (!isGone(err)) {
        // The pid is alive (listInstances drops dead ones): a slow or busy Orthex, not a stale entry. Never start a
        // second core on the same folder; give it one more, longer chance.
        try {
          return await attach(o.retryTimeoutMs ?? 15_000);
        } catch (err2) {
          if (!isGone(err2)) throw new Error(NOT_RESPONDING_MESSAGE);
        }
      }
      // Nothing listens on the port, or it answers without this launch's token: the entry is stale (pid reuse).
      removeInstance(found);
    }
  }
  const opened = await o.openDesktop?.();
  if (opened) return attached(await OrthexRemote.connect({ port: opened.port, token: opened.token }), opened);
  const local = await o.startLocal();
  let remote: OrthexRemote;
  try {
    remote = await OrthexRemote.connect({ port: local.port, token: local.token });
  } catch (err) {
    await local.close();
    throw err;
  }
  o.openBrowser(local.url);
  return {
    remote,
    started: true,
    url: local.url,
    close: async () => {
      await remote.close();
      await local.close();
    },
  };
}
