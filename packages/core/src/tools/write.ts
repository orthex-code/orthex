import fs from "node:fs";
import path from "node:path";
import { createTwoFilesPatch } from "diff";
import { z } from "zod";
import type { OrthexTool, PermissionDetail, ToolContext, ToolResult } from "../events";
import { ProtectedPathError, resolveInWorkspace, toWorkspaceRelative, WorkspaceError } from "../paths";

const fail = (output: string, summary = "failed"): ToolResult => ({ ok: false, output, summary });

function failure(err: unknown): ToolResult {
  if (err instanceof ProtectedPathError) return fail(err.message, "protected path");
  if (err instanceof WorkspaceError) {
    return fail(`Path is outside the workspace or unsafe: ${err.message}`, "outside the workspace");
  }
  if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return fail("File not found", "not found");
  return fail(err instanceof Error ? err.message : String(err));
}

interface Plan {
  abs: string;
  rel: string;
  next: string;
  diff: string;
  added: number;
  removed: number;
}

const isBinary = (buf: Buffer): boolean => buf.subarray(0, 8000).includes(0);
const toCrlf = (s: string): string => s.replace(/\r?\n/g, "\r\n");

const isResult = (x: Plan | ToolResult): x is ToolResult => "ok" in x;

function makePlan(abs: string, rel: string, prev: string, next: string): Plan {
  const diff = createTwoFilesPatch(rel, rel, prev, next);
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added++;
    else if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return { abs, rel, next, diff, added, removed };
}

function editTool<I>(
  base: Pick<OrthexTool, "name" | "description" | "input">,
  verb: string,
  plan: (input: I, ctx: ToolContext) => Plan | ToolResult,
): OrthexTool {
  const guarded = (input: I, ctx: ToolContext): Plan | ToolResult => {
    try {
      return plan(input, ctx);
    } catch (err) {
      return failure(err);
    }
  };
  return {
    ...base,
    kind: "edit",
    async prepare(input: I, ctx: ToolContext): Promise<{ detail: PermissionDetail } | ToolResult> {
      const p = guarded(input, ctx);
      if (isResult(p)) return p;
      return { detail: { kind: "edit", path: p.rel, diff: p.diff } };
    },
    async run(input: I, ctx: ToolContext): Promise<ToolResult> {
      const p = guarded(input, ctx);
      if (isResult(p)) return p;
      try {
        fs.mkdirSync(path.dirname(p.abs), { recursive: true });
        fs.writeFileSync(p.abs, p.next);
      } catch (err) {
        return failure(err);
      }
      return {
        ok: true,
        output: `${verb} ${p.rel}`,
        summary: `${verb} ${p.rel} (+${p.added} −${p.removed})`,
        diff: p.diff,
      };
    },
  };
}

export const editFileTool: OrthexTool = editTool<{ path: string; old_string: string; new_string: string }>(
  {
    name: "edit_file",
    description: "Replace one unique occurrence of old_string with new_string in a workspace file.",
    input: z.object({ path: z.string(), old_string: z.string(), new_string: z.string() }),
  },
  "edit",
  (input, ctx) => {
    const abs = resolveInWorkspace(ctx.root, input.path);
    const rel = toWorkspaceRelative(ctx.root, abs);
    if (!input.old_string) return fail("old_string must not be empty", "invalid edit");
    const buf = fs.readFileSync(abs);
    if (isBinary(buf)) return fail(`File looks binary, refusing to edit: ${rel}`, "binary file");
    const prev = buf.toString("utf8");
    const crlf = prev.includes("\r\n");
    let oldStr = input.old_string;
    let count = prev.split(oldStr).length - 1;
    if (count === 0 && crlf) {
      oldStr = toCrlf(oldStr);
      count = prev.split(oldStr).length - 1;
    }
    if (count === 0) return fail(`old_string not found in ${rel}`, "not found");
    if (count > 1) {
      return fail(`old_string appears ${count} times in ${rel}; add more context so it is unique`, "not unique");
    }
    const newStr = crlf ? toCrlf(input.new_string) : input.new_string;
    const at = prev.indexOf(oldStr);
    const next = prev.slice(0, at) + newStr + prev.slice(at + oldStr.length);
    return makePlan(abs, rel, prev, next);
  },
);

export const writeFileTool: OrthexTool = editTool<{ path: string; content: string }>(
  {
    name: "write_file",
    description: "Create or overwrite a workspace file with the given content. Parent directories are created.",
    input: z.object({ path: z.string(), content: z.string() }),
  },
  "write",
  (input, ctx) => {
    const abs = resolveInWorkspace(ctx.root, input.path);
    const rel = toWorkspaceRelative(ctx.root, abs);
    let prev = "";
    if (fs.existsSync(abs)) {
      if (!fs.statSync(abs).isFile()) return fail(`Not a file: ${rel}`);
      const buf = fs.readFileSync(abs);
      if (isBinary(buf)) return fail(`File looks binary, refusing to overwrite: ${rel}`, "binary file");
      prev = buf.toString("utf8");
    }
    return makePlan(abs, rel, prev, input.content);
  },
);
