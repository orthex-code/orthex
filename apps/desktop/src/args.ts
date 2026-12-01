import path from "node:path";

export interface ParseOptions {
  /** Dev runs (`electron <script> …`, process.defaultApp): the first positional after the exe is the script. */
  hasScript?: boolean;
}

const isFlag = (a: string): boolean => a.startsWith("-");

/**
 * The app's own argument, the folder: `--cwd=<path>` (the form launchers use) or `--cwd <path>`. Everything else
 * (Electron's and Chromium's flags, the exe, the dev script) is ignored.
 *
 * Chromium only gives switches a value with `=`, and may reorder argv so switches come before positionals (a
 * second instance's argv on Windows): `--cwd C:\proj` can arrive as `exe --cwd --other-flag … C:\proj`. A bare
 * `--cwd` therefore takes the next token when it is not a flag, else the first positional after the exe (and the
 * dev script).
 */
export function parseDesktopArgs(argv: string[], o: ParseOptions = {}): { cwd?: string } {
  for (const a of argv) {
    if (!a.startsWith("--cwd=")) continue;
    const value = a.slice("--cwd=".length);
    if (value) return { cwd: value };
  }
  const i = argv.indexOf("--cwd");
  if (i === -1) return {};
  const next = argv[i + 1];
  if (next !== undefined && next !== "" && !isFlag(next)) return { cwd: next };
  const positionals = argv.slice(1).filter((a) => a !== "" && !isFlag(a));
  const cwd = positionals[o.hasScript ? 1 : 0];
  return cwd === undefined ? {} : { cwd };
}

/** What a second launch passes to the running app (Electron's additionalData). */
export interface LaunchData {
  cwd?: string;
  workingDirectory?: string;
}

/** Absolute `cwd` for this launch: relative paths resolve against the launch's working directory. */
export function launchData(argv: string[], workingDirectory: string, o: ParseOptions = {}): LaunchData {
  const { cwd } = parseDesktopArgs(argv, o);
  return { ...(cwd !== undefined && { cwd: path.resolve(workingDirectory, cwd) }), workingDirectory };
}

/**
 * The folder a second launch asked for: its additionalData first (computed by that launch, so never reordered),
 * else its argv, resolved against its working directory. Undefined when it asked for none.
 */
export function secondInstanceCwd(
  argv: string[],
  workingDirectory: string,
  additionalData: unknown,
  o: ParseOptions = {},
): string | undefined {
  const data = (typeof additionalData === "object" && additionalData !== null ? additionalData : {}) as Record<string, unknown>;
  if (typeof data.cwd === "string" && data.cwd) {
    const base = typeof data.workingDirectory === "string" ? data.workingDirectory : workingDirectory;
    return path.resolve(base, data.cwd);
  }
  const { cwd } = parseDesktopArgs(argv, o);
  return cwd === undefined ? undefined : path.resolve(workingDirectory, cwd);
}
