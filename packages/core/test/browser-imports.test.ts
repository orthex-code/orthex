import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../src");
/** Modules the browser bundle starts from; everything they import (relative) must stay Node-free. */
const ENTRIES = ["agent-loop.ts", "gate-verify.ts", "browser/index.ts"];
const FORBIDDEN = /^(node:|fs$|path$|os$|child_process$|fast-glob$|ws$)/;

/** Runtime imports only: `import type` / `export type` statements are erased by the compiler. */
function importsOf(file: string): string[] {
  const src = fs.readFileSync(file, "utf8");
  const out: string[] = [];
  for (const m of src.matchAll(/^\s*(?:import|export)\s+(?!type\s)[^"']*?from\s+["']([^"']+)["']/gm)) out.push(m[1]);
  for (const m of src.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]);
  return out;
}

function resolveLocal(from: string, spec: string): string {
  const base = path.resolve(path.dirname(from), spec);
  for (const cand of [base, `${base}.ts`, path.join(base, "index.ts")]) if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  throw new Error(`cannot resolve ${spec} from ${from}`);
}

/** Every forbidden import reachable from the entries, as "file: module". */
export function nodeImportsFrom(entries: string[]): string[] {
  const seen = new Set<string>();
  const bad: string[] = [];
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of importsOf(file)) {
      if (spec.startsWith(".")) visit(resolveLocal(file, spec));
      else if (FORBIDDEN.test(spec)) bad.push(`${path.relative(SRC, file)}: ${spec}`);
    }
  };
  for (const e of entries) visit(path.join(SRC, e));
  return bad;
}

describe("browser bundle stays Node-free", () => {
  it("has no Node imports reachable from the browser entries", () => {
    expect(nodeImportsFrom(ENTRIES)).toEqual([]);
  });
});
