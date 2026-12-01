/**
 * AgentClient: the UI's only link to a Orthex core. WsClient talks to the local `orthex` server over its
 * token-protected WebSocket; DemoClient (demo-client.ts) is the offline web preview.
 * Core types are imported type-only so no Node code reaches the browser bundle.
 */
import type { AgentEvent, CoreState, LoginEvent, PermissionMode, ProviderId, SessionInfo, View } from "@orthex/core";

export type PermissionAnswer = "yes" | "no" | "always";

export interface ClientSettings {
  view?: View;
  mode?: PermissionMode;
  /** provider and model are always sent together. */
  provider?: ProviderId;
  model?: string;
}

export interface AgentClient {
  /** false: this client never takes an API key (the web preview), so the key setup dialog never opens. */
  readonly acceptsKeys?: boolean;
  /** Replaces the "or set <ENV> before starting orthex" line of the key dialog (the web live demo has no env). */
  readonly keyNote?: string;
  connect(): Promise<void>;
  state(): CoreState | null;
  onState(fn: (s: CoreState) => void): () => void;
  /** Includes the events replayed from a hello (history, current turn, pending permissions). */
  onEvent(fn: (e: AgentEvent) => void): () => void;
  /** Fired before a full replay (every hello, and clear): whatever the UI shows of the old session is stale. */
  onReset(fn: () => void): () => void;
  prompt(text: string): void;
  answer(id: string, a: PermissionAnswer): void;
  interrupt(): void;
  set(p: ClientSettings): void;
  setKey(provider: ProviderId, key: string): void;
  sessions(): Promise<SessionInfo[]>;
  resume(id: string): void;
  clear(): void;
  /** Starts a wallet login; progress arrives as `login` events. */
  login(): void;
  cancelLogin(): void;
  /** Ends the connection (engine teardown). */
  close(): void;
}

/** Minimal listener set; a throwing listener never stops the others. */
export class Listeners<T extends unknown[]> {
  private fns = new Set<(...args: T) => void>();

  add(fn: (...args: T) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  emit(...args: T) {
    for (const fn of [...this.fns]) {
      try {
        fn(...args);
      } catch (err) {
        console.error(err);
      }
    }
  }
}

/** ws://<host>/ws?token=<token>, with the token taken from the page's own ?token= query. */
export function wsUrlFromLocation(loc: Pick<Location, "protocol" | "host" | "search"> = location): string {
  const token = new URLSearchParams(loc.search).get("token") ?? "";
  const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${loc.host}/ws?token=${encodeURIComponent(token)}`;
}

type ServerMessage =
  | {
      type: "hello";
      state: CoreState;
      history: AgentEvent[];
      turn: AgentEvent[];
      pending: AgentEvent[];
      /** The waiting (or last failed) wallet login, so a reloaded tab still shows the code. */
      login?: LoginEvent | null;
    }
  | { type: "event"; event: AgentEvent }
  | { type: "state"; state: CoreState }
  | { type: "sessions"; list: SessionInfo[] }
  | { type: "error"; message: string };

type ClientMessage =
  | { type: "prompt"; text: string }
  | { type: "permission"; id: string; answer: PermissionAnswer }
  | { type: "interrupt" }
  | ({ type: "set" } & ClientSettings)
  | { type: "setKey"; provider: ProviderId; key: string }
  | { type: "sessions" }
  | { type: "resume"; id: string }
  | { type: "clear" }
  | { type: "login" }
  | { type: "loginCancel" };

/** The WebSocket constructor; injectable for tests. */
export type SocketFactory = (url: string) => WebSocket;

export class WsClient implements AgentClient {
  readonly acceptsKeys = true;
  private socket: WebSocket | null = null;
  private closed = false;
  private current: CoreState | null = null;
  private stateFns = new Listeners<[CoreState]>();
  private eventFns = new Listeners<[AgentEvent]>();
  private resetFns = new Listeners<[]>();
  private sessionWaiters: { resolve: (l: SessionInfo[]) => void; reject: (e: Error) => void }[] = [];

  constructor(
    private url: string,
    private createSocket: SocketFactory = (u) => new WebSocket(u),
    /** The web live demo: what to show when its sandbox ends, and the key dialog note. */
    options: { disconnectMessage?: string; keyNote?: string } = {},
  ) {
    this.disconnectMessage = options.disconnectMessage ?? "Disconnected from orthex. Restart it in your terminal, then reload.";
    this.keyNote = options.keyNote;
  }

  private readonly disconnectMessage: string;
  readonly keyNote?: string;

  connect(): Promise<void> {
    if (this.socket) return Promise.reject(new Error("Already connected"));
    return new Promise((resolve, reject) => {
      const ws = this.createSocket(this.url);
      this.socket = ws;
      let greeted = false;
      ws.onmessage = (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return this.fail("Unreadable message from orthex.");
        }
        this.receive(msg);
        if (msg.type === "hello" && !greeted) {
          greeted = true;
          resolve();
        }
      };
      ws.onclose = () => {
        if (this.socket === ws) this.socket = null;
        for (const w of this.sessionWaiters.splice(0)) w.reject(new Error("Disconnected"));
        if (!greeted) reject(new Error(this.closed ? "Closed" : "Could not connect to orthex."));
        else if (!this.closed) this.fail(this.disconnectMessage);
      };
    });
  }

  /** Closes the socket on purpose (page teardown); no "disconnected" error is reported. */
  close() {
    this.closed = true;
    const ws = this.socket;
    this.socket = null;
    for (const w of this.sessionWaiters.splice(0)) w.reject(new Error("Closed"));
    ws?.close();
  }

  state(): CoreState | null {
    return this.current;
  }

  onState(fn: (s: CoreState) => void) {
    return this.stateFns.add(fn);
  }

  onEvent(fn: (e: AgentEvent) => void) {
    return this.eventFns.add(fn);
  }

  onReset(fn: () => void) {
    return this.resetFns.add(fn);
  }

  prompt(text: string) {
    this.send({ type: "prompt", text });
  }

  answer(id: string, answer: PermissionAnswer) {
    this.send({ type: "permission", id, answer });
  }

  interrupt() {
    this.send({ type: "interrupt" });
  }

  set(p: ClientSettings) {
    if ((p.provider === undefined) !== (p.model === undefined)) {
      this.fail("Provider and model must be set together.");
      return;
    }
    this.send({ type: "set", ...p });
  }

  setKey(provider: ProviderId, key: string) {
    this.send({ type: "setKey", provider, key });
  }

  sessions(): Promise<SessionInfo[]> {
    return new Promise((resolve, reject) => {
      if (!this.send({ type: "sessions" })) return reject(new Error("Not connected"));
      this.sessionWaiters.push({ resolve, reject });
    });
  }

  resume(id: string) {
    this.send({ type: "resume", id });
  }

  clear() {
    this.send({ type: "clear" });
  }

  login() {
    this.send({ type: "login" });
  }

  cancelLogin() {
    this.send({ type: "loginCancel" });
  }

  private receive(msg: ServerMessage) {
    switch (msg.type) {
      case "hello":
        // Every hello (first connect, resume, clear) is a full reset: replay it all as fresh.
        this.current = msg.state;
        this.resetFns.emit();
        this.stateFns.emit(msg.state);
        for (const e of [...msg.history, ...msg.turn, ...msg.pending]) this.eventFns.emit(e);
        if (msg.login) this.eventFns.emit(msg.login);
        return;
      case "event":
        this.eventFns.emit(msg.event);
        return;
      case "state":
        this.current = msg.state;
        this.stateFns.emit(msg.state);
        return;
      case "sessions":
        for (const w of this.sessionWaiters.splice(0)) w.resolve(msg.list);
        return;
      case "error":
        this.fail(msg.message);
        return;
    }
  }

  /** Surfaces a client or server problem as an `error` event (the UI shows it on the status line). */
  private fail(message: string) {
    this.eventFns.emit({ type: "error", message });
  }

  private send(msg: ClientMessage): boolean {
    const ws = this.socket;
    if (!ws || ws.readyState !== 1 /* OPEN */) {
      this.fail("Not connected to orthex.");
      return false;
    }
    ws.send(JSON.stringify(msg));
    return true;
  }
}
