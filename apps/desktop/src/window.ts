import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, shell } from "electron";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const parse = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/** The parsed URL when a window may hand it to the system browser (https, or http on a loopback host), else null. */
function allowedExternal(url: string): URL | null {
  const u = parse(url);
  if (!u) return null;
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname)) ? u : null;
}

/** URLs a window may hand to the system browser: https, or http on a loopback host (the local site, /login). */
export function isAllowedExternal(url: string): boolean {
  return allowedExternal(url) !== null;
}

/** True when `url` has the same origin (scheme, host, port) as `base`. Opaque origins never match. */
export function isSameOrigin(url: string, base: string): boolean {
  const u = parse(url);
  const b = parse(base);
  return u !== null && b !== null && u.origin !== "null" && u.origin === b.origin;
}

/**
 * Opens an allowed URL in the system browser; anything else is dropped. The URL is parsed once, and its normalised
 * `href` (the one that was checked) is what gets opened, never the raw string.
 *
 * TEST-ONLY hook: with ORTHEX_DESKTOP_TEST_EXTERNAL_LOG=<file> set in an unpackaged run, the URL is appended to that
 * file instead of being opened, so the Electron smoke test can assert it. A packaged app ignores the variable.
 */
export function openExternal(url: string): void {
  const u = allowedExternal(url);
  if (!u) return;
  const testLog = app.isPackaged ? undefined : process.env.ORTHEX_DESKTOP_TEST_EXTERNAL_LOG;
  if (testLog) {
    fs.appendFileSync(testLog, `${u.href}\n`);
    return;
  }
  void shell.openExternal(u.href).catch(() => {});
}

/** The part of an Electron session that lockDownSession touches (an interface, so tests need no Electron). */
export interface PermissionSession {
  setPermissionRequestHandler: Electron.Session["setPermissionRequestHandler"];
  setPermissionCheckHandler: Electron.Session["setPermissionCheckHandler"];
}

/**
 * Denies every permission request and check on `ses` (the windows' session). Called once at startup, before any
 * window opens: the CRT needs no permission (its sound is Web Audio, which asks for none).
 */
export function lockDownSession(ses: PermissionSession): void {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
}

/**
 * Whether a subframe navigation must be blocked: one heading off the window's server origin. The main frame is left
 * to `will-navigate`; subframes are defence in depth (the server's CSP `frame-src 'none'` forbids frames anyway).
 */
export function blocksSubframeNavigation(nav: { isMainFrame: boolean; url: string }, windowUrl: string): boolean {
  return !nav.isMainFrame && !isSameOrigin(nav.url, windowUrl);
}

/**
 * A locked-down window for `folder` (its name is the title) showing that folder's local server `url`
 * (http://127.0.0.1:<port>/?token=…): isolated and sandboxed, no Node and no preload, navigation kept to the
 * server's origin (subframes too), no new windows (allowed links go to the system browser) and no webviews.
 * Permissions are denied session-wide by lockDownSession.
 * DevTools only in unpackaged (dev) runs. The caller loads `url`.
 */
export function createFolderWindow(url: string, folder: string): BrowserWindow {
  const win = new BrowserWindow({
    title: `Orthex — ${path.basename(folder)}`,
    width: 1200,
    height: 800,
    backgroundColor: "#000",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  // The title names the folder; the page's own <title> must not replace it.
  win.on("page-title-updated", (e) => e.preventDefault());

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url: target }) => {
    openExternal(target);
    return { action: "deny" };
  });
  const keepOnOrigin = (e: Electron.Event<{ url: string }>): void => {
    if (!isSameOrigin(e.url, url)) e.preventDefault();
  };
  wc.on("will-navigate", keepOnOrigin);
  wc.on("will-redirect", keepOnOrigin);
  wc.on("will-frame-navigate", (e) => {
    if (blocksSubframeNavigation(e, url)) e.preventDefault();
  });
  wc.on("will-attach-webview", (e) => e.preventDefault());
  return win;
}
