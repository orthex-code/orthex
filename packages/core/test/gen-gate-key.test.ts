import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "../../../scripts/gen-gate-key.mjs");
let root: string;
const envFile = () => path.join(root, ".env.local");
const pubFile = () => path.join(root, "packages/core/src/gate-public-key.ts");
const run = (...extra: string[]) => spawnSync(process.execPath, [script, "--root", root, ...extra], { encoding: "utf8" });
const keyLines = () => fs.readFileSync(envFile(), "utf8").split("\n").filter((l) => /ORTHEX_GATE_PRIVATE_KEY/.test(l));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-genkey-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("gen-gate-key script", () => {
  it("creates a single-line escaped key and a public key file without printing the secret", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).not.toContain("PRIVATE KEY-----");
    const lines = keyLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^ORTHEX_GATE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n.+\\n-----END PRIVATE KEY-----"$/);
    expect(fs.readFileSync(envFile(), "utf8").split("\n").filter(Boolean)).toHaveLength(1);
    expect(fs.readFileSync(pubFile(), "utf8")).toContain("export const ORTHEX_GATE_PUBLIC_KEY");
  });

  it.each(["ORTHEX_GATE_PRIVATE_KEY=x", "ORTHEX_GATE_PRIVATE_KEY = x", "export ORTHEX_GATE_PRIVATE_KEY=x", "  ORTHEX_GATE_PRIVATE_KEY=x"])(
    "refuses without --force when %s exists",
    (line) => {
      fs.writeFileSync(envFile(), `A=1\n${line}\nB=2\n`);
      const r = run();
      expect(r.status).toBe(1);
      expect(fs.readFileSync(envFile(), "utf8")).toBe(`A=1\n${line}\nB=2\n`);
      expect(fs.existsSync(pubFile())).toBe(false);
    },
  );

  it("--force replaces an old multi-line value and keeps other lines", () => {
    fs.writeFileSync(
      envFile(),
      'A=1\nORTHEX_GATE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nAAAA\nBBBB\n-----END PRIVATE KEY-----"\nB=2\n',
    );
    expect(run("--force").status).toBe(0);
    const text = fs.readFileSync(envFile(), "utf8");
    expect(keyLines()).toHaveLength(1);
    expect(text).not.toContain("AAAA");
    expect(text.split("\n").filter(Boolean)).toHaveLength(3);
    expect(text).toContain("A=1\n");
    expect(text).toContain("B=2\n");
  });
});
