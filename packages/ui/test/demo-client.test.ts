import { describe, expect, it } from "vitest";
import type { AgentEvent, CoreState } from "@orthex/core";
import { DemoClient } from "../src/demo-client";

describe("DemoClient", () => {
  it("answers any prompt with user, a DEMO text and done(stop)", () => {
    const client = new DemoClient();
    const events: AgentEvent[] = [];
    client.onEvent((e) => events.push(e));
    client.prompt("x");
    expect(events.map((e) => e.type)).toEqual(["user", "text", "done"]);
    expect(events[0]).toEqual({ type: "user", text: "x" });
    const text = events[1] as Extract<AgentEvent, { type: "text" }>;
    expect(text.delta.startsWith("DEMO —")).toBe(true);
    expect(text.delta).toBe(
      "DEMO — this is the web preview. Install orthex-code and run orthex in your project to use your own model.",
    );
    expect(events[2]).toEqual({ type: "done", reason: "stop" });
  });

  it("starts locked, on anthropic, with no key, in ~/demo-project", async () => {
    const client = new DemoClient();
    await client.connect();
    const s = client.state()!;
    expect(s.gate.ok).toBe(false);
    expect(s.gate.reason).toBe("login_required");
    expect(s.provider).toBe("anthropic");
    expect(s.keySet).toBe(false);
    expect(s.cwd).toBe("~/demo-project");
  });

  it("applies set() locally and notifies state listeners", () => {
    const client = new DemoClient();
    const seen: CoreState[] = [];
    const off = client.onState((s) => seen.push(s));
    client.set({ view: "review", mode: "auto-edit" });
    client.set({ provider: "openai", model: "gpt-5" });
    off();
    client.set({ view: "read" });
    expect(seen.map((s) => [s.view, s.mode, s.provider, s.model])).toEqual([
      ["review", "auto-edit", "anthropic", seen[0].model],
      ["review", "auto-edit", "openai", "gpt-5"],
    ]);
    expect(client.state()!.view).toBe("read");
  });

  it("has no saved sessions", async () => {
    expect(await new DemoClient().sessions()).toEqual([]);
  });
});

describe("DemoClient.close", () => {
  it("is a harmless no-op", () => {
    const client = new DemoClient();
    client.close();
    expect(client.state().gate.ok).toBe(false);
  });

  it("login only explains that wallet login works in the local app", () => {
    const client = new DemoClient();
    const events: AgentEvent[] = [];
    client.onEvent((e) => events.push(e));
    client.login();
    client.cancelLogin();
    expect(events).toEqual([{ type: "login", status: "failed", reason: "Wallet login works in the local app." }]);
  });
});
