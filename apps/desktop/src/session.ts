import { folderKey, listInstances, OrthexCore, registerInstance, resolveCwd, startServer, type KeyStore } from "@orthex/core";

export const FOLDER_IN_USE_TEXT = "This folder is already open in Orthex (another window, the CLI or MCP).";

/** Another live process (another app, `orthex` or `orthex mcp`) runs a core for the folder: never start a second. */
export class FolderInUseError extends Error {
  constructor() {
    super(FOLDER_IN_USE_TEXT);
    this.name = "FolderInUseError";
  }
}

/** A running core and its local server for one folder. */
export interface CoreServer {
  port: number;
  /** The per-launch server token; `url` carries it too. Never log either. */
  token: string;
  url: string;
  /** Interrupts the core and closes the server. */
  close(): Promise<void>;
}

/** Starts a core + server for a canonical folder. Injectable so tests run without a real core or Electron. */
export type SessionFactory = (cwd: string) => Promise<CoreServer>;

/** The production factory: a core with the desktop key store, serving the UI build in `uiDir`. */
export function coreSessionFactory(o: { uiDir: string; keyStore: KeyStore }): SessionFactory {
  return async (cwd) => {
    const core = new OrthexCore({ cwd, keyStore: o.keyStore });
    await core.init();
    const server = await startServer({ core, uiDir: o.uiDir });
    return {
      port: server.port,
      token: server.token,
      url: server.url,
      close: async () => {
        core.interrupt();
        await server.close();
      },
    };
  };
}

interface Session {
  cwd: string;
  url: string;
  close(): Promise<void>;
}

/** Unregisters still open sessions on any exit path; one process listener however many managers or sessions. */
const atExit = new Set<() => void>();
process.on("exit", () => {
  for (const fn of atExit) fn();
});

/** One core + server per folder (by folderKey), each registered as a `desktop: true` instance. */
export class SessionManager {
  private readonly sessions = new Map<string, Promise<Session>>();
  private readonly ready = new Map<string, Session>();
  /** Closes still in progress, by folder: closeAll() waits for them, and a reopen starts only after its close. */
  private readonly closing = new Map<string, Promise<void>>();

  constructor(private readonly factory: SessionFactory) {}

  /**
   * Starts the folder's core and server, or reuses the running one. Rejects for a missing folder, a folder another
   * live process already serves (FolderInUseError) or a failed start.
   */
  open(cwd: string): Promise<{ url: string }> {
    const real = resolveCwd(cwd);
    if (!real) return Promise.reject(new Error(`Not an existing folder: ${cwd}`));
    const k = folderKey(real);
    let s = this.sessions.get(k);
    if (!s) {
      const previous = this.closing.get(k);
      // Assigned before the body below first reads it (that happens only after an await).
      let started!: Promise<Session>;
      // eslint-disable-next-line prefer-const -- declared above so the async body can read it after an await
      started = (async () => {
        // Never two cores for one folder: a session still closing finishes first.
        await previous;
        const session = await this.start(real);
        // Not when close() dropped this start meanwhile (close() stops it once it is up).
        if (this.sessions.get(k) === started) this.ready.set(k, session);
        return session;
      })();
      this.sessions.set(k, started);
      // A failed start is retried on the next open.
      started.catch(() => {
        if (this.sessions.get(k) === started) this.sessions.delete(k);
      });
      s = started;
    }
    return s.then(({ url }) => ({ url }));
  }

  private async start(cwd: string): Promise<Session> {
    // listInstances drops entries whose pid is gone; this process's own sessions are handled by the maps above.
    const k = folderKey(cwd);
    if (listInstances().some((i) => i.pid !== process.pid && folderKey(i.cwd) === k)) throw new FolderInUseError();
    const cs = await this.factory(cwd);
    const unregister = registerInstance({ cwd, port: cs.port, token: cs.token, desktop: true });
    atExit.add(unregister);
    let closing: Promise<void> | undefined;
    return {
      cwd,
      url: cs.url,
      close: () => {
        closing ??= (async () => {
          unregister();
          atExit.delete(unregister);
          await cs.close();
        })();
        return closing;
      },
    };
  }

  /** Drops the folder's session from the maps at once and tracks its close until it ends. */
  private drop(k: string, s: Promise<Session>): Promise<void> {
    this.sessions.delete(k);
    this.ready.delete(k);
    const done = (async () => {
      await this.closing.get(k);
      const session = await s.catch(() => undefined);
      await session?.close();
    })();
    const tracked = done.catch(() => {});
    this.closing.set(k, tracked);
    void tracked.then(() => {
      if (this.closing.get(k) === tracked) this.closing.delete(k);
    });
    return done;
  }

  /** Unregisters and stops the folder's session (waits for a start in progress). No-op when it is not open. */
  async close(cwd: string): Promise<void> {
    const k = folderKey(resolveCwd(cwd) ?? cwd);
    const s = this.sessions.get(k);
    if (s) await this.drop(k, s);
    else await this.closing.get(k);
  }

  /** Closes every session and waits for all closes, also ones close() started and nobody awaited. */
  async closeAll(): Promise<void> {
    for (const [k, s] of [...this.sessions]) void this.drop(k, s).catch(() => {});
    await Promise.all([...this.closing.values()]);
  }

  /** Canonical folders with a running session. */
  list(): string[] {
    return [...this.ready.values()].map((s) => s.cwd);
  }
}
