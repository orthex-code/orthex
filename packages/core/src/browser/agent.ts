/**
 * BrowserAgent: one live session in a browser tab. The core's agent loop (agent-loop.ts) over in-memory files,
 * the holder's own key (memory only) and the wallet pass checked before every turn. No Node, no shell.
 */
import type { LanguageModel, ModelMessage } from "ai";
import { redactKeys, runTurnWith, type Toolset } from "../agent-loop";
import type { PermissionMode, ProviderId } from "../config";
import type { AgentEvent, CoreState, View } from "../events";
import { ORTHEX_GATE_PUBLIC_KEY } from "../gate-public-key";
import { verifyGateToken } from "../gate-verify";
import { PermissionGate, type PermissionAnswer } from "../permissions";
import { buildSystemPrompt } from "../system-prompt";
import { BROWSER_ROOT, MemoryFs } from "./memory-fs";
import { createBrowserModel, OLLAMA_IN_BROWSER, type BrowserModelFactory } from "./models";
import { SAMPLE_PROJECT } from "./sample-project";
import { memoryToolset } from "./tools";

export { OLLAMA_IN_BROWSER };

export const LOCKED_IN_BROWSER = "Your live pass has expired or is not valid. Press END, then GO LIVE to sign in again.";

export interface BrowserAgentOptions {
  /** The gate pass (JWT) from the wallet login. */
  pass: string;
  /** The workspace to start with; default the sample project. */
  files?: Record<string, string>;
  modelFactory?: BrowserModelFactory;
  /** Tests only: verify the pass with this key instead of the bundled one. */
  publicKeyPem?: string;
  now?: () => number;
}

const newSessionId = (): string => Math.random().toString(16).slice(2, 6).toUpperCase().padEnd(4, "0");

export class BrowserAgent {
  private readonly fs: MemoryFs;
  private readonly toolset: Toolset;
  private readonly factory: BrowserModelFactory;
  private readonly now: () => number;
  private readonly permissions: PermissionGate;
  private readonly keys = new Map<ProviderId, string>();
  private readonly eventFns = new Set<(e: AgentEvent) => void>();
  private readonly stateFns = new Set<(s: CoreState) => void>();
  private messages: ModelMessage[] = [];
  private provider: ProviderId = "anthropic";
  private model = "claude-sonnet-5-5";
  private mode: PermissionMode = "ask";
  private view: View = "code";
  private busy = false;
  private sessionId = newSessionId();
  private gate: CoreState["gate"] = { ok: false, reason: "login_required" };
  private controller: AbortController | undefined;

  constructor(private readonly o: BrowserAgentOptions) {
    this.fs = new MemoryFs(o.files ?? SAMPLE_PROJECT);
    this.toolset = memoryToolset(this.fs);
    this.factory = o.modelFactory ?? createBrowserModel;
    this.now = o.now ?? Date.now;
    this.permissions = new PermissionGate((e) => this.emit(e));
  }

  /** Checks the pass once; await it before the first state(). */
  async init(): Promise<void> {
    await this.checkPass();
    this.emitState();
  }

  state(): CoreState {
    return {
      cwd: BROWSER_ROOT,
      provider: this.provider,
      model: this.model,
      keySet: this.keys.has(this.provider),
      gate: this.gate,
      mode: this.mode,
      view: this.view,
      busy: this.busy,
      turnMaxMode: null,
      sessionId: this.sessionId,
    };
  }

  onEvent(fn: (e: AgentEvent) => void): () => void {
    this.eventFns.add(fn);
    return () => this.eventFns.delete(fn);
  }

  onState(fn: (s: CoreState) => void): () => void {
    this.stateFns.add(fn);
    return () => this.stateFns.delete(fn);
  }

  async prompt(text: string): Promise<void> {
    if (this.busy) throw new Error("Orthex is busy with another turn");
    this.busy = true;
    const controller = new AbortController();
    this.controller = controller;
    this.emitState();
    this.emit({ type: "user", text });
    const secrets = [...this.keys.values()];
    try {
      await this.checkPass();
      if (controller.signal.aborted) return this.emit({ type: "done", reason: "interrupted" });
      if (!this.gate.ok) {
        this.emit({ type: "error", message: LOCKED_IN_BROWSER });
        return this.emit({ type: "done", reason: "locked" });
      }
      if (this.provider === "ollama") return this.fail(OLLAMA_IN_BROWSER);
      const key = this.keys.get(this.provider);
      if (!key) return this.fail(`No API key for ${this.provider}. Paste one with /key.`);
      let model: LanguageModel;
      try {
        model = this.factory(this.provider, this.model, key);
      } catch (err) {
        return this.fail(redactKeys(err instanceof Error ? err.message : String(err), secrets));
      }
      const userMessage: ModelMessage = { role: "user", content: text };
      const result = await runTurnWith({
        model,
        system: buildSystemPrompt({ root: BROWSER_ROOT, view: this.view, os: "browser", shell: false, orthexMd: this.fs.read("ORTHEX.md") }),
        messages: [...this.messages, userMessage],
        view: this.view,
        getMode: () => this.mode,
        root: BROWSER_ROOT,
        gate: this.permissions,
        emit: (e) => this.emit(e),
        signal: controller.signal,
        secrets,
        toolset: this.toolset,
      });
      this.messages.push(userMessage, ...result.messages);
    } catch (err) {
      this.fail(`Model call failed: ${redactKeys(err instanceof Error ? err.message : String(err), secrets)}`);
    } finally {
      this.controller = undefined;
      this.busy = false;
      this.emitState();
    }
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
    this.mode = m;
    this.emitState();
  }

  setModel(provider: ProviderId, model: string): void {
    this.provider = provider;
    this.model = model;
    this.emitState();
  }

  /** Memory only: never written to any browser storage. */
  setKey(provider: ProviderId, key: string): void {
    this.keys.set(provider, key);
    this.emitState();
  }

  /** A fresh conversation on the same files. */
  clear(): void {
    if (this.busy) throw new Error("Orthex is busy with another turn");
    this.messages = [];
    this.permissions.resetAllowances();
    this.sessionId = newSessionId();
    this.emitState();
  }

  /** Opens other files (a folder from the holder's disk); they become the baseline for changed() and patch(). */
  loadFiles(files: Record<string, string>): void {
    if (this.busy) throw new Error("Orthex is busy with another turn");
    this.fs.reset(files);
    this.emitState();
  }

  changed(): string[] {
    return this.fs.changed();
  }

  patch(): string {
    return this.fs.patch();
  }

  private async checkPass(): Promise<void> {
    const r = await verifyGateToken(this.o.pass, this.now(), this.o.publicKeyPem ?? ORTHEX_GATE_PUBLIC_KEY);
    this.gate = r.ok ? { ok: true, wallet: r.wallet } : { ok: false, reason: r.reason };
  }

  private fail(message: string): void {
    this.emit({ type: "error", message });
    this.emit({ type: "done", reason: "error" });
  }

  private emit(e: AgentEvent): void {
    for (const fn of [...this.eventFns]) {
      try {
        fn(e);
      } catch (err) {
        console.error(err);
      }
    }
  }

  private emitState(): void {
    const s = this.state();
    for (const fn of [...this.stateFns]) {
      try {
        fn(s);
      } catch (err) {
        console.error(err);
      }
    }
  }
}
