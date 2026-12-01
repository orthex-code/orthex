import fs from "node:fs";
import path from "node:path";
import { ENV_KEY_NAMES, loadConfig, orthexHome, saveConfig, type OrthexConfig } from "@orthex/core";
import { CONFIG_KEYS, isMode, isProvider, MODES, PROVIDERS, UsageError, type Command, type ConfigKey } from "./args";

/** `sk-…last4` (or `…last4` for keys without the sk- prefix); short keys show nothing at all. */
export function maskKey(key: string): string {
  if (key.length <= 8) return "…";
  return `${key.startsWith("sk-") ? "sk-" : ""}…${key.slice(-4)}`;
}

function show(c: OrthexConfig, out: NodeJS.WritableStream): void {
  const lines = [`provider  ${c.provider}`, `model     ${c.model}`, `mode      ${c.mode}`];
  if (c.baseURL) lines.push(`baseURL   ${c.baseURL}`);
  lines.push("keys");
  for (const p of PROVIDERS) {
    if (p === "ollama") continue;
    const envName = ENV_KEY_NAMES[p];
    const fromEnv = envName && process.env[envName] ? ` (${envName} is set and wins)` : "";
    const stored = c.keys[p];
    lines.push(`  ${p.padEnd(11)}${stored ? maskKey(stored) : "-"}${fromEnv}`);
  }
  lines.push(`file      ${path.join(orthexHome(), "config.json")}`);
  out.write(lines.join("\n") + "\n");
}

function set(c: OrthexConfig, key: string | undefined, value: string): OrthexConfig {
  if (!(CONFIG_KEYS as readonly string[]).includes(key ?? "")) {
    throw new UsageError(`orthex config set takes ${CONFIG_KEYS.join(", ")}`);
  }
  switch (key as ConfigKey) {
    case "provider":
      if (!isProvider(value)) throw new UsageError(`provider must be one of ${PROVIDERS.join(", ")}`);
      return { ...c, provider: value };
    case "mode":
      if (!isMode(value)) throw new UsageError(`mode must be one of ${MODES.join(", ")}`);
      return { ...c, mode: value };
    case "model":
      if (!value.trim()) throw new UsageError("model must not be empty");
      return { ...c, model: value.trim() };
  }
}

/** Reads one key from stdin: with echo hidden on a TTY, or the whole piped input otherwise. */
async function readKey(stdin: NodeJS.ReadStream, stdout: NodeJS.WriteStream, provider: string): Promise<string> {
  if (!stdin.isTTY) {
    let data = "";
    stdin.setEncoding("utf8");
    for await (const chunk of stdin) data += chunk;
    return data.trim();
  }
  stdout.write(`Paste the ${provider} API key (hidden), then press Enter: `);
  return new Promise((resolve, reject) => {
    let data = "";
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    const done = (err?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stdout.write("\n");
      if (err) reject(err);
      else resolve(data.trim());
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return done();
        if (ch === "\x03") return done(new Error("Cancelled"));
        if (ch === "\x7f" || ch === "\b") data = data.slice(0, -1);
        else if (ch >= " ") data += ch;
      }
    };
    stdin.on("data", onData);
  });
}

export async function runConfig(
  cmd: Extract<Command, { cmd: "config" }>,
  io: { stdin: NodeJS.ReadStream; stdout: NodeJS.WriteStream },
): Promise<number> {
  const c = loadConfig();
  if (cmd.action === "show") {
    show(c, io.stdout);
    return 0;
  }
  if (cmd.action === "set") {
    const next = set(c, cmd.key, cmd.value ?? "");
    saveConfig(next);
    io.stdout.write(`${cmd.key} = ${next[cmd.key as ConfigKey]}\n`);
    return 0;
  }
  const provider = cmd.key ?? "";
  if (!isProvider(provider)) throw new UsageError(`provider must be one of ${PROVIDERS.join(", ")}`);
  if (provider === "ollama") throw new UsageError("ollama needs no API key");
  const key = await readKey(io.stdin, io.stdout, provider);
  if (!key) throw new UsageError("No key read from stdin. Example: orthex config set-key openai < key.txt");
  if (/\s/.test(key)) throw new UsageError("The key must be one line without spaces. Example: orthex config set-key openai < key.txt");
  saveConfig({ ...c, keys: { ...c.keys, [provider]: key } });
  io.stdout.write(`Saved the ${provider} key (${maskKey(key)}) to ${path.join(orthexHome(), "config.json")}\n`);
  return 0;
}

/** `orthex logout`: forget the wallet session. */
export function runLogout(out: NodeJS.WritableStream): number {
  const file = path.join(orthexHome(), "auth.json");
  const existed = fs.existsSync(file);
  fs.rmSync(file, { force: true });
  out.write(existed ? "Logged out.\n" : "Not logged in.\n");
  return 0;
}
