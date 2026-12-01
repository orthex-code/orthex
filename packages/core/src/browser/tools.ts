/**
 * The browser agent's tools: the CLI's file tools (same names, inputs and wording) over a MemoryFs. There is no
 * run_command: a browser tab cannot run a shell.
 */
import { createTwoFilesPatch } from "diff";
import { z } from "zod";
import type { Toolset } from "../agent-loop";
import type { OrthexTool, PermissionDetail, ToolResult, View } from "../events";
import { truncate } from "../tools/truncate";
import { MemoryWorkspaceError, type MemoryFs } from "./memory-fs";

const MAX_LIST = 500;
const MAX_MATCHES = 200;
const MAX_FILE_CHARS = 2 * 1024 * 1024;

const fail = (output: string, summary = "failed"): ToolResult => ({ ok: false, output, summary });

function failure(err: unknown): ToolResult {
  if (err instanceof MemoryWorkspaceError) return fail(err.message, "outside the workspace");
  return fail(err instanceof Error ? err.message : String(err));
}

const escapesWorkspace = (pattern: string): boolean => /^([\\/]|[a-zA-Z]:)/.test(pattern) || pattern.split(/[\\/]/).includes("..");
const outside = (what: string): ToolResult => fail(`Pattern is outside the workspace: ${what}`, "outside the workspace");

type Plan = { rel: string; next: string; diff: string; added: number; removed: number };

function makePlan(rel: string, prev: string, next: string): Plan {
  const diff = createTwoFilesPatch(rel, rel, prev, next);
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added++;
    else if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return { rel, next, diff, added, removed };
}

const isResult = (x: Plan | ToolResult): x is ToolResult => "ok" in x;
const toCrlf = (s: string): string => s.replace(/\r?\n/g, "\r\n");

function editTool<I>(fs: MemoryFs, base: Pick<OrthexTool, "name" | "description" | "input">, verb: string, plan: (input: I) => Plan | ToolResult): OrthexTool {
  const guarded = (input: I): Plan | ToolResult => {
    try {
      return plan(input);
    } catch (err) {
      return failure(err);
    }
  };
  return {
    ...base,
    kind: "edit",
    async prepare(input: I): Promise<{ detail: PermissionDetail } | ToolResult> {
      const p = guarded(input);
      return isResult(p) ? p : { detail: { kind: "edit", path: p.rel, diff: p.diff } };
    },
    async run(input: I): Promise<ToolResult> {
      const p = guarded(input);
      if (isResult(p)) return p;
      fs.write(p.rel, p.next);
      return { ok: true, output: `${verb} ${p.rel}`, summary: `${verb} ${p.rel} (+${p.added} −${p.removed})`, diff: p.diff };
    },
  };
}

/** The memory tools for `fs`, arranged by view like the CLI's (code: read + edit; review: read + git_diff). */
export function memoryToolset(fs: MemoryFs): Toolset {
  const listFiles: OrthexTool = {
    name: "list_files",
    description: "List files in the workspace matching a glob pattern (default all files). Max 500 paths.",
    kind: "read",
    input: z.object({ pattern: z.string().default("**/*") }),
    async run(input: { pattern?: string }) {
      const pattern = input.pattern ?? "**/*";
      if (escapesWorkspace(pattern)) return outside(pattern);
      const files = fs.list(pattern);
      const shown = files.slice(0, MAX_LIST);
      const extra = files.length > MAX_LIST ? `\n[${files.length - MAX_LIST} more not shown]` : "";
      return { ok: true, output: truncate(shown.join("\n") + extra), summary: `list ${pattern} (${shown.length} files)` };
    },
  };

  const readFile: OrthexTool = {
    name: "read_file",
    description: "Read a text file from the workspace. Output lines are prefixed with their line number and a tab.",
    kind: "read",
    input: z.object({ path: z.string(), offset: z.number().int().min(1).optional(), limit: z.number().int().min(1).default(2000) }),
    async run(input: { path: string; offset?: number; limit?: number }) {
      try {
        const rel = fs.normalize(input.path);
        const text = fs.read(rel);
        if (text === undefined) return fail("File not found", "not found");
        if (text.length > MAX_FILE_CHARS) return fail(`File too large (${text.length} characters, max ${MAX_FILE_CHARS}): ${rel}`);
        const lines = text.split(/\r?\n/);
        if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
        const start = Math.max(1, input.offset ?? 1);
        const slice = lines.slice(start - 1, start - 1 + (input.limit ?? 2000));
        return { ok: true, output: truncate(slice.map((l, i) => `${start + i}\t${l}`).join("\n")), summary: `read ${rel} (${slice.length} lines)` };
      } catch (err) {
        return failure(err);
      }
    },
  };

  const search: OrthexTool = {
    name: "search",
    description: "Search workspace files with a regular expression. Output lines are path:line:text. Max 200 matches.",
    kind: "read",
    input: z.object({ pattern: z.string(), glob: z.string().optional() }),
    async run(input: { pattern: string; glob?: string }, ctx) {
      let re: RegExp;
      try {
        re = new RegExp(input.pattern);
      } catch (err) {
        return fail(`Invalid regex: ${err instanceof Error ? err.message : String(err)}`);
      }
      const glob = input.glob ?? "**/*";
      if (escapesWorkspace(glob)) return outside(glob);
      const out: string[] = [];
      outer: for (const rel of fs.list(glob)) {
        if (ctx.signal.aborted) break;
        const lines = (fs.read(rel) ?? "").split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i])) {
            out.push(`${rel}:${i + 1}:${lines[i]}`);
            if (out.length >= MAX_MATCHES) break outer;
          }
        }
      }
      return { ok: true, output: truncate(out.join("\n")), summary: `search ${input.pattern} (${out.length} matches)` };
    },
  };

  const gitDiff: OrthexTool = {
    name: "git_diff",
    description: "Show the diff of every change made in this session (against the files as loaded).",
    kind: "read",
    input: z.object({ staged: z.boolean().optional() }),
    async run() {
      const patch = fs.patch();
      const lines = patch ? patch.split("\n").length - 1 : 0;
      return { ok: true, output: patch ? truncate(patch) : "No changes.", summary: `git diff (${lines} lines)` };
    },
  };

  const editFile = editTool<{ path: string; old_string: string; new_string: string }>(
    fs,
    {
      name: "edit_file",
      description: "Replace one unique occurrence of old_string with new_string in a workspace file.",
      input: z.object({ path: z.string(), old_string: z.string(), new_string: z.string() }),
    },
    "edit",
    (input) => {
      const rel = fs.normalize(input.path);
      if (!input.old_string) return fail("old_string must not be empty", "invalid edit");
      const prev = fs.read(rel);
      if (prev === undefined) return fail("File not found", "not found");
      // Like the CLI: a CRLF file (opened from a Windows folder) is matched with CRLF and keeps it.
      const crlf = prev.includes("\r\n");
      let oldStr = input.old_string;
      let count = prev.split(oldStr).length - 1;
      if (count === 0 && crlf) {
        oldStr = toCrlf(oldStr);
        count = prev.split(oldStr).length - 1;
      }
      if (count === 0) return fail(`old_string not found in ${rel}`, "not found");
      if (count > 1) return fail(`old_string appears ${count} times in ${rel}; add more context so it is unique`, "not unique");
      const newStr = crlf ? toCrlf(input.new_string) : input.new_string;
      const at = prev.indexOf(oldStr);
      return makePlan(rel, prev, prev.slice(0, at) + newStr + prev.slice(at + oldStr.length));
    },
  );

  const writeFile = editTool<{ path: string; content: string }>(
    fs,
    {
      name: "write_file",
      description: "Create or overwrite a workspace file with the given content. Parent directories are created.",
      input: z.object({ path: z.string(), content: z.string() }),
    },
    "write",
    (input) => {
      const rel = fs.normalize(input.path);
      if (!rel) return fail(`Not a file: ${input.path}`);
      return makePlan(rel, fs.read(rel) ?? "", input.content);
    },
  );

  const read = [listFiles, readFile, search];
  return {
    forView(view: View) {
      if (view === "read") return read;
      if (view === "review") return [...read, gitDiff];
      return [...read, editFile, writeFile];
    },
    relPath(_root, p) {
      try {
        return fs.normalize(p);
      } catch {
        return p;
      }
    },
  };
}
