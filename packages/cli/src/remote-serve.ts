import { memoryKeyStore, OrthexCore, startServer } from "@orthex/core";

/** Defaults for `orthex remote-serve`; the live demo broker sets the env vars. */
const DEFAULT_PORT = 3000;
const DEFAULT_TTL_MS = 15 * 60_000;
const DEFAULT_IDLE_MS = 3 * 60_000;

function positive(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * `orthex remote-serve` (hidden): the agent inside a live web demo sandbox. Keys stay in memory, the gate token
 * comes from ORTHEX_GATE_TOKEN, and the server only takes WebSocket connections from ORTHEX_REMOTE_ORIGIN with
 * ORTHEX_REMOTE_TOKEN. Exits after ORTHEX_REMOTE_TTL_MS, or after ORTHEX_REMOTE_IDLE_MS with no browser connected.
 * Never prints a token.
 */
export async function runRemoteServe(io: {
  cwd: string;
  stdout: NodeJS.WritableStream;
  env?: NodeJS.ProcessEnv;
  exit?: (code: number) => void;
}): Promise<"running"> {
  const env = io.env ?? process.env;
  const exit = io.exit ?? ((code: number) => process.exit(code));
  const token = env.ORTHEX_REMOTE_TOKEN ?? "";
  const origin = env.ORTHEX_REMOTE_ORIGIN ?? "";
  if (!env.ORTHEX_GATE_TOKEN) throw new Error("remote-serve needs ORTHEX_GATE_TOKEN");
  // The agent's shell commands inherit this process's env: the server token is not theirs to read.
  delete env.ORTHEX_REMOTE_TOKEN;

  const core = new OrthexCore({ cwd: io.cwd, keyStore: memoryKeyStore() });
  await core.init();
  if (!core.state().gate.ok) throw new Error("The gate token was not accepted");

  let idle: NodeJS.Timeout | undefined;
  let stopping = false;
  const stop = (why: string): void => {
    if (stopping) return;
    stopping = true;
    io.stdout.write(`orthex remote-serve: stopping (${why})\n`);
    core.interrupt();
    void server.close().finally(() => exit(0));
  };
  const idleMs = positive(env.ORTHEX_REMOTE_IDLE_MS, DEFAULT_IDLE_MS);
  const armIdle = (): void => {
    clearTimeout(idle);
    idle = setTimeout(() => stop("idle"), idleMs);
  };

  const server = await startServer({
    core,
    port: positive(env.ORTHEX_REMOTE_PORT, DEFAULT_PORT),
    remote: { token, origin, onSockets: (n) => (n === 0 ? armIdle() : clearTimeout(idle)) },
  });
  armIdle();
  setTimeout(() => stop("time limit"), positive(env.ORTHEX_REMOTE_TTL_MS, DEFAULT_TTL_MS));
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => stop(sig));
  io.stdout.write(`orthex remote-serve: listening on port ${server.port}\n`);
  return "running";
}
