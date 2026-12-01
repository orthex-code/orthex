import { describe, expect, it } from "vitest";
import type { CoreState } from "@orthex/core";
import { BRAND, VIEWS, VIEW_IDS, homeStatus, sessionLabel } from "../src/engine/content";
import * as content from "../src/engine/content";
import { INTRO_TITLE } from "../src/engine/intro";

const state = (over: Partial<CoreState> = {}): CoreState => ({
  cwd: "~/demo-project",
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  keySet: false,
  gate: { ok: false, reason: "login_required" },
  mode: "ask",
  view: "code",
  busy: false,
  sessionId: "demo",
  ...over,
});

describe("home status rows", () => {
  it("shows project, model + key, access and mode", () => {
    expect(homeStatus(state(), 54)).toEqual([
      ["PROJECT", "~/demo-project"],
      ["MODEL", "anthropic/claude-sonnet-5-5 · NO KEY"],
      ["ACCESS", "LOCKED"],
      ["MODE", "ask"],
    ]);
  });

  it("cuts a long project path from the left and keeps the key status on a narrow screen", () => {
    const rows = homeStatus(state({ cwd: "/home/someone/projects/very/deep/folder/app", keySet: true }), 34);
    expect(rows[0][1]).toHaveLength(26);
    expect(rows[0][1]).toBe("...ts/very/deep/folder/app");
    expect(rows[1][1]).toBe("anthropic/cla... · KEY SET");
  });

  it("labels holder, dev gate and locked access", () => {
    const wallet = "0x1234567890abcdef1234567890abcdef1234abcd";
    expect(homeStatus(state({ gate: { ok: true, wallet } }), 54)[2][1]).toBe("HOLDER 0x12...abcd");
    expect(homeStatus(state({ gate: { ok: true, dev: true } }), 54)[2][1]).toBe("DEV GATE");
    expect(homeStatus(state({ mode: "auto-edit" }), 54)[3][1]).toBe("auto-edit");
    expect(homeStatus(state({ mode: "full" }), 34)[3][1]).toBe("full · NOTHING ASKS");
  });

  it("tags the mode during an MCP turn with its cap, within the width", () => {
    expect(homeStatus(state({ mode: "ask", turnMaxMode: "auto-edit" }), 54)[3][1]).toBe("ask (MCP: auto-edit cap)");
    expect(homeStatus(state({ mode: "full", turnMaxMode: "auto-edit" }), 54)[3][1]).toBe("full (MCP: auto-edit cap)");
    expect(homeStatus(state({ mode: "full", turnMaxMode: "auto-edit" }), 34)[3][1].length).toBeLessThanOrEqual(34 - 8);
  });

  it("session header: READY, WORKING, and an MCP tag for an MCP turn", () => {
    expect(sessionLabel(state(), 54)).toBe("[ SESSION / READY ]");
    expect(sessionLabel(state({ busy: true }), 54)).toBe("[ SESSION / WORKING · ESC STOPS ]");
    expect(sessionLabel(state({ busy: true, turnMaxMode: "auto-edit" }), 54)).toBe("[ SESSION / MCP · WORKING · ESC STOPS ]");
    expect(sessionLabel(state({ busy: true, turnMaxMode: "auto-edit" }), 34)).toBe("[ SESSION / MCP · WORKING ]");
  });
});

describe("Orthex copy", () => {
  it("names the views 1 READ, 2 CODE, 3 REVIEW", () => {
    expect(VIEW_IDS.map((v) => VIEWS[v].menu)).toEqual(["1 READ", "2 CODE", "3 REVIEW"]);
  });

  it("fits the layout limits", () => {
    for (const v of VIEW_IDS) {
      expect(VIEWS[v].menu.length).toBeLessThanOrEqual(20);
      expect(VIEWS[v].field.length).toBeLessThanOrEqual(54);
      expect(VIEWS[v].shortField.length).toBeLessThanOrEqual(34);
    }
    for (const l of BRAND.bannerDesktop) expect(l.length).toBeLessThanOrEqual(61);
    for (const l of BRAND.bannerMobile) expect(l.length).toBeLessThanOrEqual(20);
  });

  it("has no earlier brand names in user-facing copy", () => {
    const text = JSON.stringify(content);
    expect(text).not.toMatch(/fresco|\$FRSC|ardor/i);
    // The boot intro's title is spaced out letter by letter.
    expect(INTRO_TITLE.replace(/ /g, "")).not.toMatch(/fresco|ardor/i);
    expect(INTRO_TITLE).toBe("N I X I E / SIGNAL GENESIS");
  });
});

describe("CRT glyph coverage", () => {
  it("draws every character of the copy and the DEMO reply (no '?' fallbacks)", async () => {
    const { GLYPH_INDEX } = await import("../src/engine/char-grid");
    const { DEMO_REPLY } = await import("../src/demo-client");
    const strings: string[] = [DEMO_REPLY];
    const walk = (v: unknown) => {
      if (typeof v === "string") strings.push(v);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk({ ...content });
    const missing = new Set([...strings.join("")].filter((ch) => ch !== "\n" && !GLYPH_INDEX.has(ch)));
    expect([...missing]).toEqual([]);
  });
});
