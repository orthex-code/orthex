import { describe, expect, it } from "vitest";
import type { AgentEvent, CoreState } from "@orthex/core";
import { DemoClient } from "../src/demo-client";
import type { AgentClient } from "../src/client";
import { runCommand } from "../src/engine/commands";
import { onAgentEvent } from "../src/engine/actions";
import type { Engine } from "../src/engine/engine";
import { Transcript } from "../src/session";
import { createAgentUi } from "../src/screens/agent-dialogs";

/** Just enough of an Engine for the command line and the agent event handling (no dialogs opened). */
function fakeEngine(client: AgentClient) {
  const logs: string[] = [];
  const E = {
    client,
    transcript: new Transcript(),
    agent: createAgentUi(),
    state: { dialog: null, commandHistory: [] as string[], historyIndex: 0 },
    dom: { input: { value: "" } },
    audio: { tick() {} },
    log: (t: string) => logs.push(t),
  } as unknown as Engine;
  return { E, logs };
}

describe("command line", () => {
  it("/model keeps the model id as typed and lower-cases the provider", () => {
    const client = new DemoClient();
    const { E } = fakeEngine(client);
    runCommand(E, "/model OpenAI gpt-5");
    expect(client.state()).toMatchObject({ provider: "openai", model: "gpt-5" });
    runCommand(E, "/MODEL anthropic Claude-Opus-X");
    expect(client.state().model).toBe("Claude-Opus-X");
  });

  it("/mode sets the permission mode and rejects unknown ones", () => {
    const client = new DemoClient();
    const { E, logs } = fakeEngine(client);
    runCommand(E, "/mode auto-edit");
    expect(client.state().mode).toBe("auto-edit");
    runCommand(E, "/mode yolo");
    expect(client.state().mode).toBe("auto-edit");
    expect(logs.at(-1)).toBe("Usage: /MODE <ask|auto-edit|full>.");
  });

  it("/login in the web preview logs that login works in the local app; /quit logs its fixed message", () => {
    const client = new DemoClient();
    const { E, logs } = fakeEngine(client);
    client.onEvent((e) => onAgentEvent(E, e));
    runCommand(E, "/login");
    expect(logs.at(-1)).toBe("Wallet login works in the local app.");
    expect(E.state.dialog).toBeNull();
    runCommand(E, "/quit");
    expect(logs.at(-1)).toBe("Close this tab; stop orthex with Ctrl+C in the terminal.");
  });

  it("free text goes to client.prompt", () => {
    const client = new DemoClient();
    const seen: AgentEvent[] = [];
    client.onEvent((e) => seen.push(e));
    const { E } = fakeEngine(client);
    runCommand(E, "fix the failing test");
    expect(seen[0]).toEqual({ type: "user", text: "fix the failing test" });
  });

  it("still sends a prompt while the core is busy (the core refuses it and says so)", () => {
    const prompts: string[] = [];
    const client = { ...new DemoClient(), state: () => ({ busy: true }) as CoreState, prompt: (t: string) => prompts.push(t) };
    const { E } = fakeEngine(client as unknown as AgentClient);
    runCommand(E, "second");
    expect(prompts).toEqual(["second"]);
  });

  it("shows a prompt that could not be sent as an error in the transcript and on the status line", () => {
    const client = {
      ...new DemoClient(),
      state: () => null,
      prompt: () => onAgentEvent(E, { type: "error", message: "Not connected to orthex." }),
    };
    const { E, logs } = fakeEngine(client as unknown as AgentClient);
    runCommand(E, "hello");
    expect(E.transcript.lines(54)).toEqual([{ text: "! Not connected to orthex.", level: 1 }]);
    expect(logs.at(-1)).toBe("! Not connected to orthex.");
  });
});
