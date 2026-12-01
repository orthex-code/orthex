import fs from "node:fs";
import path from "node:path";
import type { LanguageModel, ModelMessage } from "ai";
import { redactKeys, runTurn } from "./agent";
import { configKeyStore, type KeyStore } from "./keystore";
import { knownKeys, loadConfig, resolveKey, saveConfig, type OrthexConfig, type PermissionMode, type ProviderId } from "./config";
import type { AgentEvent, CoreState, LoginEvent, View } from "./events";
import { createFakeModel, type FakeStep } from "./fake-model";
import { checkGate, type GateResult } from "./gate";
import { startDeviceLogin, type DeviceLoginOptions, type DeviceLoginResult } from "./login";
import { PermissionGate, stricterMode, type PermissionAnswer } from "./permissions";
import { createModel, MissingKeyError } from "./providers";
import { appendToSession, createSession, listSessions, loadSession, newSessionId, type SessionInfo } from "./sessions";
import { buildSystemPrompt } from "./system-prompt";

const LOGIN_CANCELLED = "Login cancelled.";
const LOGIN_NOT_ACCEPTED = "The saved login was not accepted by this Orthex build's gate key. Run orthex login again.";

export const LOCKED_MESSAGE = "Orthex is locked. Log in with a wallet that holds $ORTHEX (orthex login).";

export class BusyError extends Error {
  constructor() {
    super("Orthex is busy with another turn");
    this.name = "BusyError";
  }
}

export interface OrthexCoreOptions {
  cwd: string;
  config?: OrthexConfig;
  modelFactory?: (c: OrthexConfig) => LanguageModel;
  /** Where API keys are stored; defaults to config.json (the CLI behaviour). */
  keyStore?: KeyStore;
  /** Device login; defaults to startDeviceLogin (tests inject a fake). */
  loginFn?: (o: DeviceLoginOptions) => Promise<DeviceLoginResult>;
}

function readOrthexMd(cwd: string): string | undefined {
  try {
    return fs.readFileSync(path.join(cwd, "ORTHEX.md"), "utf8");
  } catch {
    return undefined;
  }
}

/** Default factory: a scripted fake model when ORTHEX_FAKE_MODEL points at a JSON file, else the real provider. */
function defaultFactory(store?: KeyStore): (c: OrthexConfig) => LanguageModel {
  let fake: { file: string; model: LanguageModel } | undefined;
  return (c) => {
    const file = process.env.ORTHEX_FAKE_MODEL;
    if (!file) return createModel(c, store);
    if (fake?.file !== file) {
      fake = { file, model: createFakeModel(JSON.parse(fs.readFileSync(file, "utf8")) as FakeStep[][]) };
    }
    return fake.model;
  };
}

export class OrthexCore {
  private config: OrthexConfig;
  private readonly cwd: string;
  private readonly keyStore: KeyStore;
  private readonly customStore: boolean;
  private readonly factory: (c: OrthexConfig) => LanguageModel;
  private readonly permissions: PermissionGate;
  private readonly eventListeners = new Set<(e: AgentEvent) => void>();
  private readonly stateListeners = new Set<(s: CoreState) => void>();
  private events: AgentEvent[] = [];
  private messages: ModelMessage[] = [];
  private sessionId: string;
  private sessionOnDisk = false;
  private view: View = "code";
  private busy = false;
  private turnMaxMode: PermissionMode | null = null;
  private gate: GateResult = { ok: false, reason: "login_required" };
  private controller: AbortController | undefined;
  private readonly loginFn: (o: DeviceLoginOptions) => Promise<DeviceLoginResult>;
  private loginController: AbortController | undefined;
  /** Last waiting / failed login event (sent in every hello), null when none or after a successful login. */
  private lastLogin: LoginEvent | null = null;

  constructor(o: OrthexCoreOptions) {
    this.cwd = o.cwd;
    this.config = o.config ?? loadConfig();
    this.customStore = o.keyStore !== undefined;
    this.keyStore = o.keyStore ?? configKeyStore();
    this.factory = o.modelFactory ?? defaultFactory(this.customStore ? this.keyStore : undefined);
    this.loginFn = o.loginFn ?? startDeviceLogin;
    this.permissions = new PermissionGate((e) => this.emit(e));
    this.sessionId = newSessionId();
  }

  /** Runs the gate check once; callers await this before the first state(). */
  async init(): Promise<void> {
    this.gate = await checkGate();
    this.emitState();
  }

  state(): CoreState {
    const gate = this.gate;
    return {
      cwd: this.cwd,
      provider: this.config.provider,
      model: this.config.model,
      keySet: process.env.ORTHEX_FAKE_MODEL ? true : resolveKey(this.config, this.config.provider, this.keyStore) !== undefined,
      gate: gate.ok ? { ok: true, wallet: gate.wallet, ...(gate.dev && { dev: true }) } : { ok: false, reason: gate.reason },
      mode: this.config.mode,
      view: this.view,
      busy: this.busy,
      turnMaxMode: this.turnMaxMode,
      sessionId: this.sessionId,
    };
  }

  onEvent(fn: (e: AgentEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => void this.eventListeners.delete(fn);
  }

  onState(fn: (s: CoreState) => void): () => void {
    this.stateListeners.add(fn);
    return () => void this.stateListeners.delete(fn);
  }

  private emit(e: AgentEvent): void {
    this.events.push(e);
    for (const fn of [...this.eventListeners]) fn(e);
  }

  /** Login events go to the listeners only: they are not part of the turn (turnEvents) or the session. */
  private emitLogin(e: LoginEvent): void {
    this.lastLogin = e.status === "ok" ? null : e;
    for (const fn of [...this.eventListeners]) fn(e);
  }

  private emitState(): void {
    const s = this.state();
    for (const fn of [...this.stateListeners]) fn(s);
  }

  /** `maxMode` caps this turn's permission mode (remote callers); the live config mode still applies when stricter. */
  async prompt(text: string, opts?: { maxMode?: PermissionMode }): Promise<void> {
    if (this.busy) throw new BusyError();
    this.busy = true;
    const maxMode = opts?.maxMode;
    this.turnMaxMode = maxMode ?? null;
    const controller = new AbortController();
    this.controller = controller;
    // Pinned for the whole turn; clear() and resume() are refused while busy.
    const sessionId = this.sessionId;
    const history = this.messages;
    this.events = [];
    this.emitState();
    this.emit({ type: "user", text });
    try {
      this.gate = await checkGate();
      if (controller.signal.aborted) {
        this.emit({ type: "done", reason: "interrupted" });
        return;
      }
      if (!this.gate.ok) {
        this.emit({ type: "error", message: LOCKED_MESSAGE });
        this.emit({ type: "done", reason: "locked" });
        return;
      }
      let model: LanguageModel;
      try {
        model = this.factory(this.config);
      } catch (err) {
        if (!(err instanceof MissingKeyError)) throw err;
        this.emit({
          type: "error",
          message: `No API key for ${err.provider}. Set one with /key in the app or \`orthex config set-key ${err.provider}\`.`,
        });
        this.emit({ type: "done", reason: "error" });
        return;
      }
      const system = buildSystemPrompt({
        root: this.cwd,
        view: this.view,
        os: process.platform,
        orthexMd: readOrthexMd(this.cwd),
      });
      const userMessage: ModelMessage = { role: "user", content: text };
      if (!this.sessionOnDisk) {
        createSession(this.cwd, sessionId);
        this.sessionOnDisk = true;
      }
      const result = await runTurn({
        model,
        system,
        messages: [...history, userMessage],
        view: this.view,
        // Read live: a stricter mode set mid-turn applies to the next tool call.
        getMode: () => (maxMode ? stricterMode(maxMode, this.config.mode) : this.config.mode),
        root: this.cwd,
        gate: this.permissions,
        capped: maxMode !== undefined,
        emit: (e) => this.emit(e),
        signal: controller.signal,
        secrets: knownKeys(this.config, this.keyStore),
      });
      const added = [userMessage, ...result.messages];
      history.push(...added);
      appendToSession(sessionId, added);
    } catch (err) {
      this.emit({ type: "error", message: `Model call failed: ${redactKeys(err instanceof Error ? err.message : String(err), knownKeys(this.config, this.keyStore))}` });
      this.emit({ type: "done", reason: "error" });
    } finally {
      this.controller = undefined;
      this.busy = false;
      this.turnMaxMode = null;
      this.emitState();
    }
  }

  /**
   * Starts a wallet device login in the background (ignored while one is running). Emits login events: waiting
   * with the code and page url, then ok (after the gate is checked again and the new state emitted) or failed.
   */
  startLogin(): void {
    if (this.loginController) return;
    const controller = new AbortController();
    this.loginController = controller;
    this.lastLogin = null;
    this.runLogin(controller).catch((err: unknown) => {
      // runLogin handles its own errors; this only guards against a bug there. No token or key is in scope.
      console.error(`orthex: login ended unexpectedly: ${err instanceof Error ? err.message : String(err)}`);
      if (this.loginController === controller) this.loginController = undefined;
    });
  }

  /** Aborts a running login; it ends with a failed "Login cancelled." event. */
  cancelLogin(): void {
    this.loginController?.abort();
  }

  /** The last waiting / failed login event, or null. */
  loginStatus(): LoginEvent | null {
    return this.lastLogin;
  }

  private async runLogin(controller: AbortController): Promise<void> {
    const { signal } = controller;
    let result: DeviceLoginResult;
    try {
      result = await this.loginFn({
        signal,
        onCode: (c) => {
          if (!signal.aborted) this.emitLogin({ type: "login", status: "waiting", code: c.code, url: c.url });
        },
      });
    } catch (err) {
      result = { ok: false, reason: `Login failed: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!result.ok && signal.aborted) result = { ok: false, reason: LOGIN_CANCELLED };
    if (result.ok) {
      // The login is only a success when the gate now accepts the stored token.
      let gate: GateResult | undefined;
      try {
        gate = await checkGate();
      } catch {
        // checkGate reports its own failures as results; keep the old gate if it ever throws.
      }
      if (gate) this.gate = gate;
      if (!gate?.ok) result = { ok: false, reason: LOGIN_NOT_ACCEPTED };
    }
    this.loginController = undefined;
    // A throwing listener must not escape (nobody awaits this) or stop the final login event from being sent.
    const safely = (fn: () => void): void => {
      try {
        fn();
      } catch (err) {
        console.error(`orthex: a login listener failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    if (result.ok) {
      const { wallet } = result;
      safely(() => this.emitState());
      safely(() => this.emitLogin({ type: "login", status: "ok", wallet }));
    } else {
      const { reason } = result;
      safely(() => this.emitLogin({ type: "login", status: "failed", reason }));
    }
  }

  turnEvents(): AgentEvent[] {
    return [...this.events];
  }

  pending(): AgentEvent[] {
    return this.permissions.pending();
  }

  answerPermission(id: string, a: PermissionAnswer): boolean {
    return this.permissions.answer(id, a);
  }

  interrupt(): void {
    this.controller?.abort();
  }

  setView(v: View): void {
    this.view = v;
    this.emitState();
  }

  setMode(m: PermissionMode): void {
    this.config = { ...this.config, mode: m };
    saveConfig({ ...loadConfig(), mode: m });
    this.emitState();
  }

  setModel(provider: ProviderId, model: string): void {
    this.config = { ...this.config, provider, model };
    saveConfig({ ...loadConfig(), provider, model });
    this.emitState();
  }

  setKey(provider: ProviderId, key: string): void {
    this.keyStore.set(provider, key);
    if (!this.customStore) this.config = { ...this.config, keys: { ...this.config.keys, [provider]: key } };
    this.emitState();
  }

  listSessions(): SessionInfo[] {
    return listSessions(this.cwd);
  }

  resume(id: string): void {
    if (this.busy) throw new BusyError();
    let messages: ModelMessage[];
    try {
      messages = loadSession(id);
    } catch {
      throw new Error("Unknown session");
    }
    this.sessionId = id;
    this.sessionOnDisk = true;
    this.messages = messages;
    this.events = [];
    // "Always" answers hold for one session only.
    this.permissions.resetAllowances();
    this.emitState();
  }

  /** Rebuilds user / text / tool_end events from the stored messages. */
  history(): AgentEvent[] {
    const out: AgentEvent[] = [];
    for (const m of this.messages) {
      if (m.role === "user") {
        const text =
          typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("");
        out.push({ type: "user", text });
      } else if (m.role === "assistant") {
        if (typeof m.content === "string") out.push({ type: "text", delta: m.content });
        else for (const p of m.content) if (p.type === "text") out.push({ type: "text", delta: p.text });
      } else if (m.role === "tool") {
        for (const p of m.content) {
          if (p.type === "tool-result") out.push({ type: "tool_end", id: p.toolCallId, ok: true, summary: p.toolName });
        }
      }
    }
    return out;
  }

  clear(): void {
    if (this.busy) throw new BusyError();
    this.sessionId = newSessionId();
    this.sessionOnDisk = false;
    this.messages = [];
    this.events = [];
    this.permissions.resetAllowances();
    this.emitState();
  }
}
