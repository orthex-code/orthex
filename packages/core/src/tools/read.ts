import { execFile } from "node:child_process";
import fs from "node:fs";
import fg from "fast-glob";
import { z } from "zod";
import type { OrthexTool, ToolContext, ToolResult } from "../events";
import { ProtectedPathError, resolveInWorkspace, toWorkspaceRelative, WorkspaceError } from "../paths";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_LIST = 500;
const MAX_MATCHES = 200;
const IGNORE = ["**/node_modules/**", "**/.git/**", "**/.next/**", "**/dist/**"];

import { HEAD_CHARS, MAX_OUTPUT, omittedNote, TAIL_CHARS, truncate } from "./truncate";

export { HEAD_CHARS, MAX_OUTPUT, TAIL_CHARS, truncate };

/**
 * Streaming truncate with bounded memory: the head is kept, the tail rolls. toString() gives what truncate()
 * would give for everything pushed.
 */
export class OutputClip {
  private head = "";
  private tail = "";
  /** Characters dropped from the front of the tail so far. */
  private dropped = 0;

  push(d: string): void {
    if (this.head.length < HEAD_CHARS) {
      const room = HEAD_CHARS - this.head.length;
      this.head += d.slice(0, room);
      d = d.slice(room);
    }
    if (!d) return;
    this.tail += d;
    // Trim in batches so a stream of small chunks does not re-copy the tail on every chunk.
    const keep = MAX_OUTPUT - HEAD_CHARS;
    if (this.tail.length > 2 * keep) {
      this.dropped += this.tail.length - keep;
      this.tail = this.tail.slice(-keep);
    }
  }

  toString(): string {
    const total = this.head.length + this.dropped + this.tail.length;
    if (total <= MAX_OUTPUT) return this.head + this.tail;
    return this.head + omittedNote(total - HEAD_CHARS - TAIL_CHARS) + this.tail.slice(-TAIL_CHARS);
  }
}

const fail = (output: string, summary = "failed"): ToolResult => ({ ok: false, output, summary });

function failure(err: unknown): ToolResult {
  if (err instanceof ProtectedPathError) return fail(err.message, "protected path");
  if (err instanceof WorkspaceError) {
    return fail(`Path is outside the workspace or unsafe: ${err.message}`, "outside the workspace");
  }
  if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return fail("File not found", "not found");
  return fail(err instanceof Error ? err.message : String(err));
}

const OUTSIDE = (what: string): ToolResult =>
  fail(`Pattern is outside the workspace: ${what}`, "outside the workspace");

/** Reject absolute or parent-relative glob patterns. */
function escapesWorkspace(pattern: string): boolean {
  return /^([\\/]|[a-zA-Z]:)/.test(pattern) || pattern.split(/[\\/]/).includes("..");
}

const GLOB_OPTS = { ignore: IGNORE, dot: true, onlyFiles: true, followSymbolicLinks: false } as const;

/** Glob inside root, dropping anything that resolves outside the workspace. */
async function globInside(root: string, pattern: string): Promise<string[]> {
  const files = await fg(pattern, { cwd: root, ...GLOB_OPTS });
  return files.filter((f) => {
    try {
      resolveInWorkspace(root, f);
      return true;
    } catch {
      return false;
    }
  });
}

function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0);
}

export const listFilesTool: OrthexTool = {
  name: "list_files",
  description: "List files in the workspace matching a glob pattern (default all files). Max 500 paths.",
  kind: "read",
  input: z.object({ pattern: z.string().default("**/*") }),
  async run(input: { pattern?: string }, ctx: ToolContext) {
    try {
      const pattern = input.pattern ?? "**/*";
      if (escapesWorkspace(pattern)) return OUTSIDE(pattern);
      const files = await globInside(ctx.root, pattern);
      files.sort();
      const shown = files.slice(0, MAX_LIST);
      const extra = files.length > MAX_LIST ? `\n[${files.length - MAX_LIST} more not shown]` : "";
      return { ok: true, output: truncate(shown.join("\n") + extra), summary: `list ${pattern} (${shown.length} files)` };
    } catch (err) {
      return failure(err);
    }
  },
};

export const readFileTool: OrthexTool = {
  name: "read_file",
  description: "Read a text file from the workspace. Output lines are prefixed with their line number and a tab.",
  kind: "read",
  input: z.object({
    path: z.string(),
    offset: z.number().int().min(1).optional(),
    limit: z.number().int().min(1).default(2000),
  }),
  async run(input: { path: string; offset?: number; limit?: number }, ctx: ToolContext) {
    try {
      const abs = resolveInWorkspace(ctx.root, input.path);
      const rel = toWorkspaceRelative(ctx.root, abs);
      const stat = fs.statSync(abs);
      if (!stat.isFile()) return fail(`Not a file: ${rel}`);
      if (stat.size > MAX_FILE_BYTES) return fail(`File too large (${stat.size} bytes, max ${MAX_FILE_BYTES}): ${rel}`);
      const buf = fs.readFileSync(abs);
      if (isBinary(buf)) return fail(`File looks binary: ${rel}`);
      const lines = buf.toString("utf8").split(/\r?\n/);
      if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
      const start = Math.max(1, input.offset ?? 1);
      const slice = lines.slice(start - 1, start - 1 + (input.limit ?? 2000));
      const output = slice.map((l, i) => `${start + i}\t${l}`).join("\n");
      return { ok: true, output: truncate(output), summary: `read ${rel} (${slice.length} lines)` };
    } catch (err) {
      return failure(err);
    }
  },
};

export const searchTool: OrthexTool = {
  name: "search",
  description: "Search workspace files with a regular expression. Output lines are path:line:text. Max 200 matches.",
  kind: "read",
  input: z.object({ pattern: z.string(), glob: z.string().optional() }),
  async run(input: { pattern: string; glob?: string }, ctx: ToolContext) {
    let re: RegExp;
    try {
      re = new RegExp(input.pattern);
    } catch (err) {
      return fail(`Invalid regex: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      const glob = input.glob ?? "**/*";
      if (escapesWorkspace(glob)) return OUTSIDE(glob);
      const files = (await globInside(ctx.root, glob)).sort();
      const out: string[] = [];
      outer: for (const rel of files) {
        if (ctx.signal.aborted) break;
        let buf: Buffer;
        try {
          const abs = resolveInWorkspace(ctx.root, rel);
          const stat = fs.statSync(abs);
          if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
          buf = fs.readFileSync(abs);
        } catch {
          continue;
        }
        if (isBinary(buf)) continue;
        const lines = buf.toString("utf8").split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i])) {
            out.push(`${rel}:${i + 1}:${lines[i]}`);
            if (out.length >= MAX_MATCHES) break outer;
          }
        }
      }
      return { ok: true, output: truncate(out.join("\n")), summary: `search ${input.pattern} (${out.length} matches)` };
    } catch (err) {
      return failure(err);
    }
  },
};

export const gitDiffTool: OrthexTool = {
  name: "git_diff",
  description: "Show the git diff of the workspace (unstaged by default, or staged).",
  kind: "read",
  input: z.object({ staged: z.boolean().optional() }),
  run(input: { staged?: boolean }, ctx: ToolContext) {
    const args = ["diff", ...(input.staged ? ["--staged"] : [])];
    return new Promise<ToolResult>((resolve) => {
      execFile(
        "git",
        args,
        { cwd: ctx.root, env: { ...process.env, LC_ALL: "C" }, maxBuffer: 16 * 1024 * 1024, signal: ctx.signal, windowsHide: true },
        (err, stdout, stderr) => {
          if (err) {
            if (/not a git repository/i.test(stderr)) return resolve(fail("Not a git repository."));
            return resolve(fail(stderr.trim() || err.message));
          }
          const lines = stdout ? stdout.split("\n").length - 1 : 0;
          resolve({
            ok: true,
            output: stdout ? truncate(stdout) : "No changes.",
            summary: `git diff${input.staged ? " --staged" : ""} (${lines} lines)`,
          });
        },
      );
    });
  },
};
