import readline from "node:readline";
import { loadConfig, OrthexCore, type AgentEvent, type PermissionAnswer } from "@orthex/core";
import type { Command } from "./args";
import { startupWarnings } from "./warnings";

/** 24-bit colours only: up/added = blue #7CC4FF, down/removed = #FF8466. Never green or red. */
const UP = "\x1b[38;2;124;196;255m";
const DOWN = "\x1b[38;2;255;132;102m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

type DoneReason = Extract<AgentEvent, { type: "done" }>["reason"];

/** Model and tool text may carry terminal control sequences: show ESC and other C0 controls as visible marks. */
function clean(s: string): string {
  return s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, (c) => (c === "\x1b" ? "␛" : c === "\r" ? "" : "�"));
}

function paint(color: boolean, code: string, s: string): string {
  return color ? `${code}${s}${RESET}` : s;
}

function formatDiff(diff: string, color: boolean): string {
  return diff
    .replace(/\n$/, "")
    .split("\n")
    .map((raw) => {
      const line = clean(raw);
      if (/^(\+\+\+|---|@@|Index:|====)/.test(line)) return paint(color, DIM, `    ${line}`);
      if (line.startsWith("+")) return `    ${paint(color, UP, line)}`;
      if (line.startsWith("-")) return `    ${paint(color, DOWN, line)}`;
      return `    ${line}`;
    })
    .join("\n");
}

/**
 * One event as printed by `orthex -p`. Text deltas come back as-is (they stream mid-line); every other event is
 * one or more whole lines without the trailing newline. A normal stop prints nothing.
 */
export function formatEvent(e: AgentEvent, color: boolean): string {
  switch (e.type) {
    case "user":
      return paint(color, BOLD, `YOU > ${clean(e.text)}`);
    case "text":
      return clean(e.delta);
    case "tool_start":
      return paint(color, DIM, `  ▶ ${clean(e.summary)}`);
    case "tool_end":
      return e.ok ? `  ${paint(color, UP, "✓")} ${clean(e.summary)}` : `  ${paint(color, DOWN, "✗")} ${clean(e.summary)}`;
    case "permission":
      if (e.detail.kind === "command") return `  ? ${clean(e.tool)} wants to run: ${clean(e.detail.command)}`;
      return `  ? ${clean(e.tool)} wants to edit ${clean(e.detail.path)}\n${formatDiff(e.detail.diff, color)}`;
    case "permission_resolved":
      return paint(color, DIM, `  · answered ${e.answer}`);
    case "error":
      return paint(color, DOWN, `error: ${clean(e.message)}`);
    case "done":
      return e.reason === "stop" ? "" : paint(color, DIM, `[stopped: ${e.reason.replace("_", " ")}]`);
    case "login":
      // Wallet login runs from the app (or `orthex login`), never inside a headless turn.
      return "";
  }
}

/** 0 done, 1 error / max_steps / interrupted, 2 a permission was refused, 3 locked. */
export function exitCodeFor(reason: DoneReason | undefined, refused: boolean): number {
  if (reason === "locked") return 3;
  if (refused) return 2;
  return reason === "stop" ? 0 : 1;
}

function parseAnswer(s: string): PermissionAnswer | undefined {
  const a = s.trim().toLowerCase();
  if (a === "y" || a === "yes") return "yes";
  if (a === "n" || a === "no" || a === "") return "no";
  if (a === "a" || a === "always") return "always";
  return undefined;
}

export interface PrintIo {
  cwd: string;
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
  /** Notices (DEV GATE, start-up warnings); process.stderr by default. */
  stderr?: NodeJS.WritableStream;
}

/** `orthex -p`: one turn, streamed to stdout. Resolves to the exit code. */
export async function runPrint(cmd: Extract<Command, { cmd: "print" }>, io: PrintIo): Promise<number> {
  const { stdin, stdout } = io;
  const color = stdout.isTTY === true && !process.env.NO_COLOR;
  // Ask only when a person can both see the question and answer it.
  const interactive = stdin.isTTY === true && stdout.isTTY === true;
  const base = loadConfig();
  // Overrides are for this run only: the core's setters persist just the field they change, on top of the file.
  const config = {
    ...base,
    ...(cmd.mode && { mode: cmd.mode }),
    ...(cmd.provider && { provider: cmd.provider }),
    ...(cmd.model && { model: cmd.model }),
  };
  const core = new OrthexCore({ cwd: io.cwd, config });
  await core.init();
  // Notices go to stderr so stdout carries only the turn.
  const stderr = io.stderr ?? process.stderr;
  if (core.state().gate.dev) stderr.write("DEV GATE\n");
  for (const w of startupWarnings(io.cwd, core.state().mode)) stderr.write(w + "\n");

  let midLine = false;
  let refused = false;
  let reason: DoneReason | undefined;
  let rl: readline.Interface | undefined;
  let interrupts = 0;
  const onSigint = () => {
    if (++interrupts > 1) process.exit(130);
    core.interrupt();
  };
  // Permission questions are asked one at a time, in the order they arrive.
  let asking: Promise<void> = Promise.resolve();

  const writeLine = (s: string) => {
    if (midLine) stdout.write("\n");
    midLine = false;
    if (s) stdout.write(s + "\n");
  };

  let rlClosed = false;
  /** One answer line, or null once the input is closed (EOF, Ctrl+D, or the turn ended). */
  const question = (): Promise<string | null> =>
    new Promise((resolve) => {
      if (rlClosed) return resolve(null);
      const onClose = () => resolve(null);
      rl!.once("close", onClose);
      rl!.question("Allow? [y]es / [n]o / [a]lways: ", (a) => {
        rl!.off("close", onClose);
        resolve(a);
      });
    });

  const ask = async (id: string): Promise<void> => {
    if (!rl) {
      rl = readline.createInterface({ input: stdin, output: stdout });
      rl.on("close", () => (rlClosed = true));
      // Ctrl+C while a question is open: the line editor eats it, so forward it.
      rl.on("SIGINT", onSigint);
    }
    let answer: PermissionAnswer | undefined;
    while (!answer) {
      const line = await question();
      answer = line === null ? "no" : parseAnswer(line);
    }
    // A question left over from a finished (interrupted) turn answers nothing and refuses nothing.
    if (core.answerPermission(id, answer) && answer === "no") refused = true;
  };

  core.onEvent((e) => {
    if (e.type === "user") return;
    if (e.type === "text") {
      const s = formatEvent(e, color);
      if (s) {
        stdout.write(s);
        midLine = !s.endsWith("\n");
      }
      return;
    }
    if (e.type === "done") reason = e.reason;
    writeLine(formatEvent(e, color));
    if (e.type !== "permission") return;
    if (!interactive) {
      refused = true;
      writeLine(paint(color, DIM, "  no TTY to ask: answering no"));
      core.answerPermission(e.id, "no");
      return;
    }
    asking = asking.then(() => ask(e.id));
  });

  process.on("SIGINT", onSigint);
  try {
    await core.prompt(cmd.prompt);
  } finally {
    process.off("SIGINT", onSigint);
    rl?.close();
  }
  writeLine("");
  return exitCodeFor(reason, refused);
}
