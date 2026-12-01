/**
 * Local Orthex UI entry (served by the `orthex` CLI). Same engine as the web /terminal route, but the agent is the
 * local core behind the token-protected WebSocket: ws://<this host>/ws?token=<the page's ?token=>.
 * The token stays in the URL so a reload reconnects and the server replays the transcript.
 */
import { WsClient, wsUrlFromLocation } from "./client";
import { Engine } from "./engine";

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

const engine = new Engine(
  {
    canvas: byId<HTMLCanvasElement>("terminal-canvas"),
    input: byId<HTMLInputElement>("terminal-input"),
    controls: byId("terminal-controls"),
    status: byId("terminal-status"),
    copy: byId("terminal-copy"),
    fallback: byId("terminal-fallback"),
  },
  { client: new WsClient(wsUrlFromLocation()) },
);

byId("terminal-reconnect").addEventListener("click", () => location.reload());
(window as unknown as { __orthex?: unknown }).__orthex = engine.debugApi();
void engine.boot();
