import path from "node:path";
import { app, BrowserWindow, dialog, Menu, safeStorage, session } from "electron";
import { autoUpdater } from "electron-updater";
import { folderKey, siteUrl } from "@orthex/core";
import { version } from "../package.json";
import { launchData, secondInstanceCwd } from "./args";
import { readDesktopFile, writeDesktopFile } from "./desktop-file";
import { openAtStartup, pickFolder, REFUSED_TEXT, type OpenOutcome, type RefusedReason } from "./folders";
import { safeStorageKeyStore } from "./keys";
import { coreSessionFactory, FolderInUseError, SessionManager } from "./session";
import { UpdateController, updatesEnabled, type UpdateUi } from "./updates";
import { createFolderWindow, lockDownSession, openExternal } from "./window";

/** How long quitting waits for the cores and servers to close. */
const QUIT_WAIT_MS = 3000;

/** One window per folder, by folderKey. */
const windows = new Map<string, BrowserWindow>();
/** Opens in progress, so a double request for one folder makes one window. */
const opening = new Map<string, Promise<OpenOutcome>>();
let sessions: SessionManager;
/** True while a folder picker is showing: a second launch without a folder must not open another one. */
let picking = false;
/** Set in packaged builds unless ORTHEX_NO_UPDATE=1. */
let updates: UpdateController | null = null;
/** Dev runs (`electron <script>`) have the script as the first positional argument. */
const argOptions = { hasScript: Boolean(process.defaultApp) };

async function chooseFolder(): Promise<string | null> {
  const parent = BrowserWindow.getFocusedWindow();
  const options: Electron.OpenDialogOptions = { title: "Open a project folder", properties: ["openDirectory"] };
  picking = true;
  try {
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  } finally {
    picking = false;
  }
}

async function refused(reason: RefusedReason, folder: string): Promise<void> {
  await dialog.showMessageBox({ type: "warning", title: "Orthex", message: REFUSED_TEXT[reason], detail: folder });
}

/** Opens `argCwd` (when given and allowed) or a folder from the picker. */
async function pickAndOpen(argCwd?: string): Promise<void> {
  const cwd = await pickFolder({ argCwd, desktopFile: null, choose: chooseFolder, onRefused: refused });
  if (cwd) await openFolder(cwd);
}

function focus(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.focus();
}

/** Focuses the folder's window, or starts its session and opens one. `cwd` is canonical (from pickFolder). */
function openFolder(cwd: string): Promise<OpenOutcome> {
  const k = folderKey(cwd);
  const existing = windows.get(k);
  if (existing) {
    focus(existing);
    return Promise.resolve("opened");
  }
  let p = opening.get(k);
  if (!p) {
    p = createWindow(cwd, k).finally(() => opening.delete(k));
    opening.set(k, p);
  }
  return p;
}

async function createWindow(cwd: string, k: string): Promise<OpenOutcome> {
  let url: string;
  try {
    ({ url } = await sessions.open(cwd));
  } catch (err) {
    if (err instanceof FolderInUseError) {
      await dialog.showMessageBox({ type: "warning", title: "Orthex", message: err.message, detail: cwd });
      return "in_use";
    }
    dialog.showErrorBox("Orthex", `Could not start Orthex in ${cwd}.\n\n${err instanceof Error ? err.message : String(err)}`);
    return "failed";
  }
  const win = createFolderWindow(url, cwd);
  windows.set(k, win);
  win.on("closed", () => {
    windows.delete(k);
    sessions.close(cwd).catch(() => {});
  });
  try {
    writeDesktopFile({ lastFolder: cwd });
  } catch {
    // Best effort: only the next launch's default folder depends on it.
  }
  await win.loadURL(url);
  return "opened";
}

function buildMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "File",
        submenu: [
          {
            label: "Open Folder…",
            accelerator: "CmdOrCtrl+O",
            click: () => void pickAndOpen(),
          },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "Help",
        submenu: [
          { label: "Orthex notes", click: () => openExternal(siteUrl()) },
          ...(updates ? [{ label: "Check for Updates…", click: () => void updates?.check(true) }] : []),
        ],
      },
    ]),
  );
}

const updateUi: UpdateUi = {
  async info(message) {
    await dialog.showMessageBox({ type: "info", title: "Orthex", message });
  },
  async askRestart(version) {
    const r = await dialog.showMessageBox({
      type: "info",
      title: "Orthex",
      message: `Orthex ${version} is ready to install.`,
      detail: "Restart now to update, or it installs the next time you quit Orthex.",
      buttons: ["Restart now", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    return r.response === 0;
  },
};

async function start(): Promise<void> {
  // Once for the session every window uses, before the first window: no permission is ever granted.
  lockDownSession(session.defaultSession);
  sessions = new SessionManager(coreSessionFactory({ uiDir: path.join(__dirname, "ui"), keyStore: safeStorageKeyStore(safeStorage) }));
  const previous = readDesktopFile();
  // How a launcher (orthex mcp) starts this app: the packaged exe, or electron.exe plus this script for dev runs.
  writeDesktopFile({ exe: process.execPath, version, args: app.isPackaged ? undefined : [path.resolve(__filename)] });
  if (updatesEnabled(app.isPackaged, process.env)) updates = new UpdateController(autoUpdater, updateUi);
  buildMenu();

  // A folder already open in another process shows its message, then the picker (quit only if that is cancelled).
  await openAtStartup(
    {
      argCwd: launchData(process.argv, process.cwd(), argOptions).cwd,
      desktopFile: previous,
      choose: chooseFolder,
      onRefused: refused,
    },
    openFolder,
  );
  if (windows.size === 0) app.quit();
  else void updates?.check(false);
}

// The folder travels as additionalData too: Electron may reorder or extend a second launch's argv.
if (!app.requestSingleInstanceLock({ ...launchData(process.argv, process.cwd(), argOptions) })) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv, workingDirectory, additionalData) => {
    const cwd = secondInstanceCwd(argv, workingDirectory, additionalData, argOptions);
    if (cwd === undefined) {
      const win = BrowserWindow.getFocusedWindow() ?? [...windows.values()].at(-1);
      if (win) focus(win);
      // No window yet: a picker or a window is already on its way (startup, Open Folder); do not add a second.
      if (win || picking || opening.size > 0 || !sessions) return;
    }
    void pickAndOpen(cwd);
  });

  app.on("window-all-closed", () => app.quit());

  let quitting = false;
  app.on("will-quit", (e) => {
    if (quitting || !sessions) return;
    e.preventDefault();
    quitting = true;
    const wait = new Promise<void>((resolve) => setTimeout(resolve, QUIT_WAIT_MS));
    // app.exit, not app.quit: a quit() called while this quit is still being dispatched is ignored, and the
    // windows are already closed by now.
    void Promise.race([sessions.closeAll(), wait]).finally(() => app.exit(0));
  });

  void app
    .whenReady()
    .then(start)
    .catch((err: unknown) => {
      dialog.showErrorBox("Orthex", `Orthex could not start.\n\n${err instanceof Error ? err.message : String(err)}`);
      app.quit();
    });
}
