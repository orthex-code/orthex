/**
 * Offline client for the public web preview (/terminal). No model, no network: every prompt gets the same
 * labelled DEMO answer, settings change only this tab's copy of the state, and keys are never kept.
 */
import type { AgentEvent, CoreState, SessionInfo } from "@orthex/core";
import { Listeners, type AgentClient, type ClientSettings } from "./client";

export const DEMO_REPLY =
  "DEMO — this is the web preview. Install orthex-code and run orthex in your project to use your own model.";

export const DEMO_LOGIN = "Wallet login works in the local app.";

export class DemoClient implements AgentClient {
  /** The preview never asks for a key, so visitors are never invited to paste one into a public page. */
  readonly acceptsKeys = false;
  private current: CoreState = {
    cwd: "~/demo-project",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    keySet: false,
    gate: { ok: false, reason: "login_required" },
    mode: "ask",
    view: "code",
    busy: false,
    turnMaxMode: null,
    sessionId: "demo",
  };
  private stateFns = new Listeners<[CoreState]>();
  private eventFns = new Listeners<[AgentEvent]>();
  private resetFns = new Listeners<[]>();

  async connect() {
    this.resetFns.emit();
    this.stateFns.emit(this.current);
  }

  state(): CoreState {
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
    this.eventFns.emit({ type: "user", text });
    this.eventFns.emit({ type: "text", delta: DEMO_REPLY });
    this.eventFns.emit({ type: "done", reason: "stop" });
  }

  answer() {}

  interrupt() {}

  set(p: ClientSettings) {
    const next = { ...this.current };
    if (p.view) next.view = p.view;
    if (p.mode) next.mode = p.mode;
    if (p.provider && p.model) {
      next.provider = p.provider;
      next.model = p.model;
    }
    this.current = next;
    this.stateFns.emit(next);
  }

  /** The web preview never stores or sends a key. */
  setKey() {}

  async sessions(): Promise<SessionInfo[]> {
    return [];
  }

  resume() {}

  clear() {
    this.resetFns.emit();
  }

  /** The web preview never logs in or opens a page: it only says where login works. */
  login() {
    this.eventFns.emit({ type: "login", status: "failed", reason: DEMO_LOGIN });
  }

  cancelLogin() {}

  close() {}
}
