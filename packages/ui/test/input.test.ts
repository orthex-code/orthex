import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreState } from "@orthex/core";
import type { AgentClient } from "../src/client";
import type { Engine } from "../src/engine/engine";
import { bindInput } from "../src/engine/input";
import { createAgentUi } from "../src/screens/agent-dialogs";
import { Transcript } from "../src/session";

type Handler = (e: unknown) => void;

/** Binds the real input handlers to a fake engine and returns the command line's keydown handler. */
function boundEngine(dialog: string | null) {
  vi.stubGlobal("document", {});
  vi.stubGlobal("window", {});
  const handlers: { target: unknown; type: string; fn: Handler }[] = [];
  const input = { value: "", focus() {}, blur() {} };
  const core = { provider: "anthropic", model: "m", busy: false } as CoreState;
  const E = {
    client: { acceptsKeys: true, state: () => core } as unknown as AgentClient,
    transcript: new Transcript(),
    agent: createAgentUi(),
    reduced: true,
    regions: [],
    cleanups: [] as (() => void)[],
    dom: { input, canvas: { focus() {} } },
    audio: { tick() {} },
    state: { dialog, dialogClosing: 0, mobile: false, commandHistory: [], historyIndex: 0, detailPage: 0, detailPages: 1 },
    listen: (target: unknown, type: string, fn: Handler) => handlers.push({ target, type, fn }),
  } as unknown as Engine;
  bindInput(E);
  const keydown = handlers.find((h) => h.target === input && h.type === "keydown")!.fn;
  const press = (key: string) => {
    const ev = { key, repeat: false, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, prevented: false, preventDefault() { ev.prevented = true; } };
    keydown(ev);
    return ev;
  };
  return { E, input, press };
}

afterEach(() => vi.unstubAllGlobals());

describe("command line keys", () => {
  it("1-5 pick the setup provider while the key field is empty, instead of typing into the key", () => {
    const { E, input, press } = boundEngine("setup");
    const ev = press("2");
    expect(ev.prevented).toBe(true);
    expect(E.agent.keyProvider).toBe("openai");
    expect(input.value).toBe("");
  });

  it("digits are part of the key once typing has started", () => {
    const { E, input, press } = boundEngine("setup");
    input.value = "sk-";
    const ev = press("2");
    expect(ev.prevented).toBe(false);
    expect(E.agent.keyProvider).toBe("anthropic");
  });

  it("digits are ordinary text outside setup", () => {
    const { E, press } = boundEngine(null);
    expect(press("3").prevented).toBe(false);
    expect(E.agent.keyProvider).toBe("anthropic");
  });

  it("PgUp scrolls the transcript from the command line", () => {
    const { E, press } = boundEngine(null);
    for (let i = 0; i < 60; i++) E.transcript.apply({ type: "error", message: `line ${i}` });
    E.transcript.view(54, 18);
    const bottom = E.transcript.offset;
    expect(press("PageUp").prevented).toBe(true);
    expect(E.transcript.offset).toBeLessThan(bottom);
    expect(E.transcript.follow).toBe(false);
  });
});
