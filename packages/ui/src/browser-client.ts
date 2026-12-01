/**
 * BrowserClient: the AgentClient for a live session that runs in this tab (BrowserAgent from @orthex/core/browser).
 * It only adapts; the agent loop, files, key and pass check live in the agent. Typed against LiveAgent so the UI
 * package needs no runtime import of core.
 */
import type { AgentEvent, CoreState, PermissionMode, ProviderId, SessionInfo, View } from "@orthex/core";
import { Listeners, type AgentClient, type ClientSettings, type PermissionAnswer } from "./client";

export const LIVE_KEY_NOTE = "Live in your browser: the key stays in this tab's memory and goes only to your provider.";
const ALREADY_SIGNED_IN = "You are already signed in for this live session.";

/** What BrowserClient needs from a BrowserAgent. */
export interface LiveAgent {
  init(): Promise<void>;
  state(): CoreState;
  onEvent(fn: (e: AgentEvent) => void): () => void;
  onState(fn: (s: CoreState) => void): () => void;
  prompt(text: string): Promise<void>;
  answerPermission(id: string, a: PermissionAnswer): boolean;
  interrupt(): void;
  setView(v: View): void;
  setMode(m: PermissionMode): void;
  setModel(provider: ProviderId, model: string): void;
  setKey(provider: ProviderId, key: string): void;
  clear(): void;
  loadFiles(files: Record<string, string>): void;
  changed(): string[];
  patch(): string;
}

export class BrowserClient implements AgentClient {
  readonly acceptsKeys = true;
  readonly keyNote = LIVE_KEY_NOTE;
  private eventFns = new Listeners<[AgentEvent]>();
  private stateFns = new Listeners<[CoreState]>();
  private resetFns = new Listeners<[]>();
  private unsubs: (() => void)[] = [];

  constructor(private agent: LiveAgent) {
    this.unsubs.push(
      agent.onEvent((e) => this.eventFns.emit(e)),
      agent.onState((s) => this.stateFns.emit(s)),
    );
  }

  async connect(): Promise<void> {
    await this.agent.init();
    this.resetFns.emit();
    this.stateFns.emit(this.agent.state());
  }

  state(): CoreState {
    return this.agent.state();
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

  /** A refused prompt (busy) is an error only, like the local server: a `done` here would end the running turn's UI. */
  prompt(text: string): void {
    this.agent.prompt(text).catch((err: unknown) => {
      this.eventFns.emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
    });
  }

  answer(id: string, a: PermissionAnswer): void {
    this.agent.answerPermission(id, a);
  }

  interrupt(): void {
    this.agent.interrupt();
  }

  set(p: ClientSettings): void {
    if (p.view) this.agent.setView(p.view);
    if (p.mode) this.agent.setMode(p.mode);
    if (p.provider && p.model) this.agent.setModel(p.provider, p.model);
  }

  setKey(provider: ProviderId, key: string): void {
    this.agent.setKey(provider, key);
  }

  async sessions(): Promise<SessionInfo[]> {
    return [];
  }

  resume(): void {}

  clear(): void {
    try {
      this.agent.clear();
    } catch (err) {
      this.eventFns.emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
      return;
    }
    this.resetFns.emit();
  }

  /** The wallet login already happened on the page before this session started. */
  login(): void {
    this.eventFns.emit({ type: "login", status: "failed", reason: ALREADY_SIGNED_IN });
  }

  cancelLogin(): void {}

  close(): void {
    this.agent.interrupt();
    for (const u of this.unsubs.splice(0)) u();
  }

  loadFiles(files: Record<string, string>): void {
    this.agent.loadFiles(files);
  }

  changed(): string[] {
    return this.agent.changed();
  }

  patch(): string {
    return this.agent.patch();
  }
}
