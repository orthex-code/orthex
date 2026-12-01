import os from "node:os";
import { isHomeOrRoot, resolveCwd } from "@orthex/core";
import type { DesktopFile } from "./desktop-file";

export type RefusedReason = "home_or_root" | "not_a_folder";

export const REFUSED_TEXT: Record<RefusedReason, string> = {
  home_or_root: "Orthex can't open your home folder or a drive root. Choose a project folder.",
  not_a_folder: "That is not an existing folder. Choose a project folder.",
};

export interface PickFolderOptions {
  /** `--cwd` from the command line. */
  argCwd?: string;
  desktopFile: DesktopFile | null;
  /** Shows the folder picker; null when the user cancels. */
  choose: () => Promise<string | null>;
  /** Defaults to os.homedir(). */
  home?: string;
  /** Told why a folder given by `--cwd` or the picker was refused; awaited before the picker opens again. */
  onRefused?: (reason: RefusedReason, folder: string) => void | Promise<void>;
}

/**
 * Which folder to open: `--cwd`, else the last folder used, else the picker. Returns the canonical path, or null
 * when the user cancels the picker. Home folders and drive roots are refused, like `orthex mcp`. A refused or
 * missing `--cwd` opens the picker (never the last folder: the user asked for a specific one); a last folder that
 * is gone or not allowed is skipped silently.
 */
export async function pickFolder(o: PickFolderOptions): Promise<string | null> {
  const home = o.home ?? os.homedir();
  const check = (p: string): { ok: string } | { refused: RefusedReason } => {
    const real = resolveCwd(p);
    if (!real) return { refused: "not_a_folder" };
    if (isHomeOrRoot(real, home)) return { refused: "home_or_root" };
    return { ok: real };
  };
  const tryExplicit = async (p: string): Promise<string | undefined> => {
    const r = check(p);
    if ("ok" in r) return r.ok;
    await o.onRefused?.(r.refused, p);
    return undefined;
  };

  if (o.argCwd !== undefined) {
    const got = await tryExplicit(o.argCwd);
    if (got) return got;
  } else if (o.desktopFile?.lastFolder) {
    const r = check(o.desktopFile.lastFolder);
    if ("ok" in r) return r.ok;
  }

  for (;;) {
    const chosen = await o.choose();
    if (chosen === null) return null;
    const got = await tryExplicit(chosen);
    if (got) return got;
  }
}

/** How opening a folder went: a window is showing, the folder is open in another process, or the start failed. */
export type OpenOutcome = "opened" | "in_use" | "failed";

/**
 * Startup: picks a folder as pickFolder does (`--cwd`, else the last folder, else the picker) and opens it. When the
 * folder is already open elsewhere (`open` resolves "in_use", having told the user), the picker opens again instead
 * of giving up; the in-use folder stays refused, since opening it again resolves "in_use" again. Resolves once a
 * folder opened or failed, or the user cancelled the picker.
 */
export async function openAtStartup(first: PickFolderOptions, open: (cwd: string) => Promise<OpenOutcome>): Promise<void> {
  let options = first;
  for (;;) {
    const cwd = await pickFolder(options);
    if (cwd === null) return;
    if ((await open(cwd)) !== "in_use") return;
    options = { ...options, argCwd: undefined, desktopFile: null };
  }
}
