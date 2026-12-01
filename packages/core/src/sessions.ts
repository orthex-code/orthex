import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ModelMessage } from "ai";
import { orthexHome } from "./paths";

export interface SessionInfo {
  id: string;
  cwd: string;
  created: string;
  title: string;
}

const sessionsDir = (): string => path.join(orthexHome(), "sessions");
const ID_RE = /^\d{8}-\d{6}-[0-9a-f]{4}$/;
const sessionFile = (id: string): string => path.join(sessionsDir(), `${id}.jsonl`);

function assertId(id: string): void {
  if (!ID_RE.test(id)) throw new Error(`Invalid session id: ${id}`);
}

function makeId(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const time = `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `${date}-${time}-${crypto.randomBytes(2).toString("hex")}`;
}

/** Reserve a fresh session id in memory; nothing is written until createSession is called with it. */
export function newSessionId(): string {
  return makeId(new Date());
}

/** Create a session file with a meta line and return its id (a reserved id, or a fresh one). */
export function createSession(cwd: string, reserved?: string): string {
  const now = new Date();
  fs.mkdirSync(sessionsDir(), { recursive: true });
  const meta = JSON.stringify({ kind: "meta", cwd, created: now.toISOString() }) + "\n";
  if (reserved !== undefined) {
    assertId(reserved);
    fs.writeFileSync(sessionFile(reserved), meta, { flag: "wx" });
    return reserved;
  }
  for (let attempt = 0; ; attempt++) {
    const id = makeId(now);
    try {
      fs.writeFileSync(sessionFile(id), meta, { flag: "wx" });
      return id;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 20) throw err;
    }
  }
}

/** Append messages, one JSON line each. Only ModelMessages are stored, never keys. */
export function appendToSession(id: string, messages: ModelMessage[]): void {
  assertId(id);
  if (messages.length === 0) return;
  const lines = messages.map((message) => JSON.stringify({ kind: "message", message }) + "\n").join("");
  fs.appendFileSync(sessionFile(id), lines);
}

interface Parsed {
  meta?: { cwd: string; created: string };
  messages: ModelMessage[];
}

/** Parse a session file; malformed lines (e.g. a half-written tail) are skipped. */
function parse(id: string): Parsed | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(sessionFile(id), "utf8");
  } catch {
    return undefined;
  }
  const out: Parsed = { messages: [] };
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let obj: { kind?: string; cwd?: string; created?: string; message?: ModelMessage };
    try {
      const v: unknown = JSON.parse(line);
      if (typeof v !== "object" || v === null || Array.isArray(v)) continue;
      obj = v as typeof obj;
    } catch {
      continue;
    }
    if (obj.kind === "meta" && typeof obj.cwd === "string" && typeof obj.created === "string") {
      out.meta ??= { cwd: obj.cwd, created: obj.created };
    } else if (obj.kind === "message" && typeof obj.message === "object" && obj.message !== null && typeof obj.message.role === "string") {
      out.messages.push(obj.message);
    }
  }
  return out;
}

export function loadSession(id: string): ModelMessage[] {
  assertId(id);
  return parse(id)?.messages ?? [];
}

function titleOf(messages: ModelMessage[]): string {
  for (const m of messages) {
    if (m.role !== "user") continue;
    let text: string | undefined;
    if (typeof m.content === "string") text = m.content;
    else {
      const part = m.content.find((p) => p.type === "text");
      if (part && part.type === "text") text = part.text;
    }
    if (text && text.trim()) return text.slice(0, 60);
  }
  return "(empty)";
}

const norm = (p: string): string => (process.platform === "win32" ? p.toLowerCase() : p);

/** Sessions newest first, optionally filtered to one cwd. */
export function listSessions(cwd?: string): SessionInfo[] {
  let files: string[];
  try {
    files = fs.readdirSync(sessionsDir()).filter((f) => f.endsWith(".jsonl"));
  } catch {
    return [];
  }
  const out: SessionInfo[] = [];
  for (const f of files) {
    const id = f.slice(0, -".jsonl".length);
    const parsed = parse(id);
    if (!parsed?.meta) continue;
    if (cwd !== undefined && norm(parsed.meta.cwd) !== norm(cwd)) continue;
    out.push({ id, cwd: parsed.meta.cwd, created: parsed.meta.created, title: titleOf(parsed.messages) });
  }
  return out.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}
