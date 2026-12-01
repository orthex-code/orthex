#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { version } from "../package.json";
import { parseArgs, USAGE, UsageError } from "./args";
import { runConfig, runLogout } from "./config-cmd";
import { runLogin } from "./login-cmd";
import { runUi } from "./launch";
import { runMcp } from "./mcp";
import { runPrint } from "./print";
import { runRemoteServe } from "./remote-serve";

const EXIT_USAGE = 64;

/** The built UI sits next to the bundle: dist/ui (copied from packages/ui/dist at build time). */
const uiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui");

async function main(argv: string[]): Promise<number | "running"> {
  const { stdin, stdout } = process;
  const cwd = process.cwd();
  const cmd = parseArgs(argv);
  switch (cmd.cmd) {
    case "help":
      stdout.write(USAGE + "\n");
      return 0;
    case "version":
      stdout.write(`orthex ${version}\n`);
      return 0;
    case "login":
      return runLogin(cmd, { stdout });
    case "logout":
      return runLogout(stdout);
    case "mcp":
      // Serves until stdin ends; only then does the usual exit path run.
      await runMcp({ stdin, stdout, stderr: process.stderr, cwd, uiDir });
      return 0;
    case "config":
      return runConfig(cmd, { stdin, stdout });
    case "print":
      return runPrint(cmd, { cwd, stdin, stdout });
    case "ui":
      return runUi(cmd, { cwd, uiDir, stdout });
    case "remote-serve":
      return runRemoteServe({ cwd, stdout });
  }
}

/**
 * Ends with `code`. The process is left to end on its own once stdout has drained, so piped output is never cut
 * short: on Windows, Node 26 can abort in libuv (an async.c assertion) when process.exit runs right after fetch
 * calls (seen after `orthex login`). The unref'd fallback timer is armed before the write, so a forced exit still
 * follows if something holds the event loop, even when the write callback never runs.
 * The regression test ("exits 0 when the first poll is already approved" in test/login-cmd.test.ts) only
 * reproduces the crash on Node 26 under Windows; elsewhere it passes either way.
 */
function exit(code: number): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), 1000).unref();
  process.stdout.write("");
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== "running") exit(code);
  },
  (err: unknown) => {
    if (err instanceof UsageError) {
      process.stderr.write(`orthex: ${err.message}\n\n${USAGE}\n`);
      exit(EXIT_USAGE);
      return;
    }
    process.stderr.write(`orthex: ${err instanceof Error ? err.message : String(err)}\n`);
    exit(1);
  },
);
