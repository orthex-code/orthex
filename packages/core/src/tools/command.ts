import { spawn, type ChildProcess } from "node:child_process";
import { z } from "zod";
import type { OrthexTool, PermissionDetail, ToolContext, ToolResult } from "../events";
import { OutputClip } from "./read";

const DEFAULT_TIMEOUT_MS = 120000;
const MAX_TIMEOUT_MS = 600000;
const KILL_GRACE_MS = 2000;

function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    const k = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    k.on("error", () => child.kill());
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

const label = (command: string): string => (command.length > 40 ? `${command.slice(0, 40)}…` : command);

export const runCommandTool: OrthexTool = {
  name: "run_command",
  description: "Run a shell command in the workspace root. Output merges stdout and stderr. Default timeout 120000 ms.",
  kind: "command",
  input: z.object({ command: z.string(), timeout_ms: z.number().int().min(1).max(MAX_TIMEOUT_MS).default(DEFAULT_TIMEOUT_MS) }),
  async prepare(input: { command: string }): Promise<{ detail: PermissionDetail }> {
    return { detail: { kind: "command", command: input.command } };
  },
  run(input: { command: string; timeout_ms?: number }, ctx: ToolContext): Promise<ToolResult> {
    const timeoutMs = input.timeout_ms ?? DEFAULT_TIMEOUT_MS;
    const name = label(input.command);
    return new Promise<ToolResult>((resolve) => {
      if (ctx.signal.aborted) {
        return resolve({ ok: false, output: "Aborted before start.", summary: `run ${name} (aborted)` });
      }
      const child = spawn(input.command, {
        shell: true,
        stdio: ["ignore", "pipe", "pipe"],
        cwd: ctx.root,
        windowsHide: true,
        detached: process.platform !== "win32",
      });
      // Head plus a rolling tail: the end of a long log (usually the error) always reaches the model.
      const out = new OutputClip();
      let reason: "timeout" | "abort" | undefined;
      let settled = false;
      let grace: NodeJS.Timeout | undefined;
      const onData = (d: string) => out.push(d);
      for (const stream of [child.stdout, child.stderr]) {
        stream?.setEncoding("utf8");
        stream?.on("data", onData);
      }

      const finish = (code: number | null, sig?: NodeJS.Signals | null, err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(grace);
        ctx.signal.removeEventListener("abort", onAbort);
        const body = out.toString();
        if (err) return resolve({ ok: false, output: err.message, summary: `run ${name} (failed)` });
        if (reason === "timeout") {
          return resolve({
            ok: false,
            output: `${body}\n[command timed out after ${timeoutMs} ms and was killed]`.trim(),
            summary: `run ${name} (timed out)`,
          });
        }
        if (reason === "abort") {
          return resolve({ ok: false, output: `${body}\n[command aborted]`.trim(), summary: `run ${name} (aborted)` });
        }
        const status = code === null && sig ? `signal ${sig}` : `exit ${code}`;
        resolve({ ok: code === 0, output: body, summary: `run ${name} (${status})` });
      };

      const stop = (why: "timeout" | "abort") => {
        if (reason) return;
        reason = why;
        killTree(child);
        // If a grandchild keeps the pipes open, do not wait forever.
        grace = setTimeout(() => finish(null), KILL_GRACE_MS);
      };
      const timer = setTimeout(() => stop("timeout"), timeoutMs);
      const onAbort = () => stop("abort");
      ctx.signal.addEventListener("abort", onAbort, { once: true });

      child.on("error", (err) => finish(null, null, err));
      child.on("close", (code, sig) => finish(code, sig));
    });
  },
};
