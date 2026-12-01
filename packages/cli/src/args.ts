import type { PermissionMode, ProviderId } from "@orthex/core";

export const PROVIDERS: readonly ProviderId[] = ["anthropic", "openai", "google", "openrouter", "ollama"];
export const MODES: readonly PermissionMode[] = ["ask", "auto-edit", "full"];
export const CONFIG_KEYS = ["provider", "model", "mode"] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

interface RunOverrides {
  mode?: PermissionMode;
  provider?: ProviderId;
  model?: string;
}

export type Command =
  | ({ cmd: "ui"; port?: number; open: boolean } & RunOverrides)
  | ({ cmd: "print"; prompt: string } & RunOverrides)
  | { cmd: "config"; action: "show" | "set" | "set-key"; key?: string; value?: string }
  | { cmd: "login"; open: boolean }
  | { cmd: "logout" }
  | { cmd: "mcp" }
  /** Hidden: the agent inside a live web demo sandbox (see remote-serve.ts). Not in USAGE. */
  | { cmd: "remote-serve" }
  | { cmd: "help" }
  | { cmd: "version" };

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export const USAGE = `Usage:
  orthex [--port <n>] [--no-open] [--mode <m>] [--provider <p> --model <id>]
      Start Orthex in this folder and open its terminal in the browser.
  orthex -p <prompt> [--mode <m>] [--provider <p> --model <id>]
      Run one prompt and print the result (exit 0 done, 1 error, 2 refused, 3 locked, 64 usage).
  orthex config [show]
  orthex config set provider|model|mode <value>
  orthex config set-key <provider>      (reads the key from stdin)
  orthex login [--no-open]      Sign in with your wallet (opens the site in your browser)
  orthex mcp      Run the MCP server on stdio (tools orthex_task, orthex_status)
  orthex logout | help | --version

Modes: ${MODES.join(", ")}. Providers: ${PROVIDERS.join(", ")}.
--mode, --provider and --model apply to this run only.`;

export function isProvider(v: string): v is ProviderId {
  return (PROVIDERS as readonly string[]).includes(v);
}

export function isMode(v: string): v is PermissionMode {
  return (MODES as readonly string[]).includes(v);
}

const FLAGS_WITH_VALUE = new Set(["-p", "--print", "--mode", "--provider", "--model", "--port"]);

/** Splits `--flag=value` and reads the flags; positionals are kept in order. */
function readFlags(argv: string[]): { flags: Map<string, string | true>; positionals: string[] } {
  const flags = new Map<string, string | true>();
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("-") || arg === "-") {
      positionals.push(arg);
      continue;
    }
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if (flags.has(name)) throw new UsageError(`${name} given twice`);
    if (FLAGS_WITH_VALUE.has(name)) {
      const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "") throw new UsageError(`${name} needs a value`);
      flags.set(name, value);
    } else if (["--no-open", "-h", "--help", "-v", "--version"].includes(name) && eq < 0) {
      flags.set(name, true);
    } else {
      throw new UsageError(`Unknown option ${name}`);
    }
  }
  return { flags, positionals };
}

function overrides(flags: Map<string, string | true>): RunOverrides {
  const out: RunOverrides = {};
  const mode = flags.get("--mode") as string | undefined;
  const provider = flags.get("--provider") as string | undefined;
  const model = flags.get("--model") as string | undefined;
  if (mode !== undefined) {
    if (!isMode(mode)) throw new UsageError(`--mode must be one of ${MODES.join(", ")}`);
    out.mode = mode;
  }
  if (provider !== undefined) {
    if (!isProvider(provider)) throw new UsageError(`--provider must be one of ${PROVIDERS.join(", ")}`);
    if (model === undefined) throw new UsageError("--provider needs --model");
    out.provider = provider;
  }
  if (model !== undefined) out.model = model;
  return out;
}

function noFlags(flags: Map<string, string | true>, what: string): void {
  const first = flags.keys().next();
  if (!first.done) throw new UsageError(`${first.value} does not apply to orthex ${what}`);
}

function parseConfig(rest: string[]): Command {
  const [action = "show", ...args] = rest;
  if (action === "show") {
    if (args.length) throw new UsageError("orthex config show takes no arguments");
    return { cmd: "config", action: "show" };
  }
  if (action === "set") {
    if (args.length !== 2) throw new UsageError("Usage: orthex config set provider|model|mode <value>");
    return { cmd: "config", action: "set", key: args[0], value: args[1] };
  }
  if (action === "set-key") {
    if (args.length === 0) throw new UsageError("Usage: orthex config set-key <provider>");
    if (args.length > 1) throw new UsageError("The key is read from stdin, never from the command line: orthex config set-key <provider>");
    return { cmd: "config", action: "set-key", key: args[0] };
  }
  throw new UsageError(`Unknown config action "${action}"`);
}

export function parseArgs(argv: string[]): Command {
  const { flags, positionals } = readFlags(argv);
  if (flags.has("-h") || flags.has("--help")) return { cmd: "help" };
  if (flags.has("-v") || flags.has("--version")) return { cmd: "version" };

  const [sub, ...rest] = positionals;
  if (sub !== undefined) {
    if (sub === "login") {
      const open = !flags.delete("--no-open");
      noFlags(flags, sub);
      if (rest.length) throw new UsageError("orthex login takes no arguments");
      return { cmd: "login", open };
    }
    noFlags(flags, sub);
    switch (sub) {
      case "config":
        return parseConfig(rest);
      case "logout":
      case "mcp":
      case "remote-serve":
      case "help":
        if (rest.length) throw new UsageError(`orthex ${sub} takes no arguments`);
        return { cmd: sub };
      default:
        throw new UsageError(`Unknown command "${sub}". To run a prompt use orthex -p "<prompt>".`);
    }
  }

  const prompt = (flags.get("-p") ?? flags.get("--print")) as string | undefined;
  if (flags.has("-p") && flags.has("--print")) throw new UsageError("-p given twice");
  const run = overrides(flags);
  if (prompt !== undefined) {
    for (const f of ["--port", "--no-open"]) if (flags.has(f)) throw new UsageError(`${f} does not apply to -p`);
    return { cmd: "print", prompt, ...run };
  }
  const cmd: Command = { cmd: "ui", open: !flags.has("--no-open"), ...run };
  const port = flags.get("--port") as string | undefined;
  if (port !== undefined) {
    const n = Number(port);
    if (!/^\d+$/.test(port) || n > 65535) throw new UsageError("--port must be a number from 0 to 65535");
    cmd.port = n;
  }
  return cmd;
}
