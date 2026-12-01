import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { Duplex } from "node:stream";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type { OrthexCore } from "./core";
import { resolveInWorkspace } from "./paths";

export interface OrthexServer {
  port: number;
  token: string;
  url: string;
  close(): Promise<void>;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

const ClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("prompt"), text: z.string(), maxMode: z.enum(["ask", "auto-edit", "full"]).optional() }),
  z.object({ type: z.literal("permission"), id: z.string(), answer: z.enum(["yes", "no", "always"]) }),
  z.object({ type: z.literal("interrupt") }),
  z.object({
    type: z.literal("set"),
    view: z.enum(["read", "code", "review"]).optional(),
    mode: z.enum(["ask", "auto-edit", "full"]).optional(),
    provider: z.enum(["anthropic", "openai", "google", "openrouter", "ollama"]).optional(),
    model: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("setKey"),
    provider: z.enum(["anthropic", "openai", "google", "openrouter", "ollama"]),
    key: z.string().min(1),
  }),
  z.object({ type: z.literal("sessions") }),
  z.object({ type: z.literal("resume"), id: z.string() }),
  z.object({ type: z.literal("clear") }),
  z.object({ type: z.literal("login") }),
  z.object({ type: z.literal("loginCancel") }),
]);

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function tokenMatches(expected: string, given: string | undefined): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Remote mode, used only inside a live web demo sandbox (`orthex remote-serve`): listens on every interface,
 * accepts any Host (the sandbox proxy terminates TLS in front of it), accepts WebSocket upgrades only from
 * `origin` (the website), and uses the given token. Wallet login messages are refused: the gate token comes
 * from the environment. Never used by the CLI or the desktop app.
 */
export interface RemoteServerOptions {
  token: string;
  origin: string;
  /** Called whenever the number of connected sockets changes. */
  onSockets?: (count: number) => void;
}

export async function startServer(o: {
  core: OrthexCore;
  uiDir?: string;
  port?: number;
  remote?: RemoteServerOptions;
}): Promise<OrthexServer> {
  const { core, uiDir, remote } = o;
  if (remote && (remote.token.length < 32 || !/^https?:\/\/[^/]+$/.test(remote.origin))) {
    throw new Error("Remote mode needs a token of at least 32 characters and an origin like https://example.com");
  }
  const token = remote?.token ?? crypto.randomBytes(32).toString("hex");
  let port = 0;
  const sockets = new Set<WebSocket>();

  const hostOk = (host: string | undefined): boolean =>
    remote ? typeof host === "string" && host.length > 0 : host === `127.0.0.1:${port}` || host === `localhost:${port}`;
  const originOk = (origin: string | undefined): boolean =>
    remote ? origin === remote.origin : origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
  const tokenOk = (req: http.IncomingMessage, url: URL): boolean => {
    const header = req.headers["x-orthex-token"];
    const given = (typeof header === "string" ? header : undefined) ?? url.searchParams.get("token") ?? undefined;
    return tokenMatches(token, given);
  };

  const send = (ws: WebSocket, msg: unknown): void => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const broadcast = (msg: unknown): void => {
    const data = JSON.stringify(msg);
    for (const ws of sockets) if (ws.readyState === ws.OPEN) ws.send(data);
  };

  let unsubEvent = (): void => {};
  let unsubState = (): void => {};

  const text = (res: http.ServerResponse, status: number, body: string): void => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end(body);
  };

  const serveStatic = (res: http.ServerResponse, pathname: string): void => {
    if (!uiDir) {
      if (pathname === "/") text(res, 200, "Orthex UI not built");
      else text(res, 404, "Not found");
      return;
    }
    try {
      const rel = decodeURIComponent(pathname).replace(/^[\\/]+/, "");
      const file = resolveInWorkspace(uiDir, rel === "" ? "index.html" : rel);
      if (!fs.statSync(file).isFile()) return text(res, 404, "Not found");
      const body = fs.readFileSync(file);
      res.writeHead(200, {
        "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy": "frame-ancestors 'none'; frame-src 'none'",
      });
      res.end(body);
    } catch {
      // WorkspaceError (escape attempt), ENOENT, bad encoding, bad characters: all look like a missing file.
      text(res, 404, "Not found");
    }
  };

  const server = http.createServer((req, res) => {
    if (!hostOk(req.headers.host)) return text(res, 403, "Forbidden");
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    } catch {
      return text(res, 400, "Bad request");
    }
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (!tokenOk(req, url)) return text(res, 401, "Unauthorized");
      if (req.method === "GET" && url.pathname === "/api/state") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify(core.state()));
        return;
      }
      return text(res, 404, "Not found");
    }
    if (req.method !== "GET" && req.method !== "HEAD") return text(res, 405, "Method not allowed");
    serveStatic(res, url.pathname);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  const reject = (socket: Duplex, status: number, reason: string): void => {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  };

  server.on("upgrade", (req, socket, head) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    } catch {
      return reject(socket, 400, "Bad Request");
    }
    if (!hostOk(req.headers.host)) return reject(socket, 403, "Forbidden");
    if (url.pathname !== "/ws") return reject(socket, 404, "Not Found");
    if (!tokenOk(req, url)) return reject(socket, 401, "Unauthorized");
    if (!originOk(req.headers.origin)) return reject(socket, 403, "Forbidden");
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws));
  });

  const handle = (ws: WebSocket, msg: z.infer<typeof ClientMessage>): void => {
    switch (msg.type) {
      case "prompt":
        // Fire and forget: the turn streams its progress as events.
        core.prompt(msg.text, { maxMode: msg.maxMode }).catch((err) => send(ws, { type: "error", message: errMessage(err) }));
        return;
      case "permission":
        core.answerPermission(msg.id, msg.answer);
        return;
      case "interrupt":
        core.interrupt();
        return;
      case "set":
        if ((msg.provider === undefined) !== (msg.model === undefined)) {
          throw new Error("provider and model must be set together");
        }
        if (msg.view) core.setView(msg.view);
        if (msg.mode) core.setMode(msg.mode);
        if (msg.provider && msg.model) core.setModel(msg.provider, msg.model);
        return;
      case "setKey":
        core.setKey(msg.provider, msg.key);
        return;
      case "sessions":
        send(ws, { type: "sessions", list: core.listSessions() });
        return;
      case "resume":
        core.resume(msg.id);
        // Rebuilt history replaces whatever the client was showing.
        broadcast(helloOf());
        return;
      case "clear":
        core.clear();
        broadcast(helloOf());
        return;
      case "login":
        if (remote) throw new Error("Wallet login is done on the website for the live demo");
        // Runs in the background; progress is broadcast as login events.
        core.startLogin();
        return;
      case "loginCancel":
        if (remote) return;
        core.cancelLogin();
        return;
    }
  };

  const helloOf = () => {
    const state = core.state();
    return {
      type: "hello",
      state,
      history: core.history(),
      turn: state.busy ? core.turnEvents() : [],
      pending: core.pending(),
      // A reloaded tab still shows a login code that is waiting (or the reason the last login failed).
      login: core.loginStatus(),
    };
  };

  const onConnection = (ws: WebSocket): void => {
    send(ws, helloOf());
    sockets.add(ws);
    remote?.onSockets?.(sockets.size);
    const drop = (): void => {
      if (sockets.delete(ws)) remote?.onSockets?.(sockets.size);
    };
    ws.on("close", drop);
    ws.on("error", drop);
    ws.on("message", (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(data));
      } catch {
        return send(ws, { type: "error", message: "Invalid JSON" });
      }
      const r = ClientMessage.safeParse(parsed);
      if (!r.success) {
        const t = typeof parsed === "object" && parsed !== null ? (parsed as { type?: unknown }).type : undefined;
        const known = ClientMessage.options.some((opt) => opt.shape.type.value === t);
        return send(ws, { type: "error", message: known ? `Invalid ${String(t)} message` : "Unknown message type" });
      }
      try {
        handle(ws, r.data);
      } catch (err) {
        send(ws, { type: "error", message: errMessage(err) });
      }
    });
  };

  await new Promise<void>((resolve, reject2) => {
    server.once("error", reject2);
    server.listen(o.port ?? 0, remote ? "0.0.0.0" : "127.0.0.1", () => {
      server.off("error", reject2);
      resolve();
    });
  });
  port = (server.address() as { port: number }).port;
  unsubEvent = core.onEvent((event) => broadcast({ type: "event", event }));
  unsubState = core.onState((state) => broadcast({ type: "state", state }));

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      unsubEvent();
      unsubState();
      for (const ws of sockets) ws.terminate();
      sockets.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    })();
    return closing;
  };

  return { port, token, url: `http://127.0.0.1:${port}/?token=${token}`, close };
}
