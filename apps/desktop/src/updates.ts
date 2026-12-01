/**
 * Auto-update from GitHub Releases (electron-updater; the feed is set in electron-builder.yml `publish`).
 * Packaged builds only. The update downloads by itself; when it is ready the user picks Restart now or Later,
 * and Later installs it on the next quit. The installer's sha512 from latest.yml is checked before it runs.
 */

/** The part of electron-updater's autoUpdater this module uses. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void;
  on(event: string, listener: (arg: unknown) => void): unknown;
  removeListener(event: string, listener: (arg: unknown) => void): unknown;
}

export interface UpdateUi {
  info(message: string): Promise<void>;
  /** True for Restart now, false for Later. */
  askRestart(version: string): Promise<boolean>;
}

export function updatesEnabled(isPackaged: boolean, env: NodeJS.ProcessEnv): boolean {
  return isPackaged && env.ORTHEX_NO_UPDATE !== "1";
}

function versionOf(info: unknown): string {
  const v = (info as { version?: unknown } | null)?.version;
  return typeof v === "string" ? v : "";
}

export class UpdateController {
  private downloaded: string | null = null;
  private asking = false;

  constructor(
    private readonly updater: Updater,
    private readonly ui: UpdateUi,
  ) {
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on("update-downloaded", (info) => {
      if (this.downloaded !== null) return;
      this.downloaded = versionOf(info);
      void this.offerRestart();
    });
    // Without a listener an "error" event would throw. Background failures stay quiet; manual checks report theirs.
    updater.on("error", () => {});
  }

  /** `manual`: from the menu, so every outcome is reported. A background check reports nothing. */
  async check(manual: boolean): Promise<void> {
    if (this.downloaded !== null) {
      if (manual) await this.offerRestart();
      return;
    }
    let available: string | null = null;
    const onAvailable = (info: unknown): void => {
      available = versionOf(info);
    };
    this.updater.on("update-available", onAvailable);
    try {
      await this.updater.checkForUpdates();
      if (!manual) return;
      await this.ui.info(
        available === null
          ? "Orthex is up to date."
          : `Orthex ${available} is downloading. You will be asked to restart when it is ready.`,
      );
    } catch (err) {
      if (manual) await this.ui.info(`Could not check for updates.\n\n${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.updater.removeListener("update-available", onAvailable);
    }
  }

  private async offerRestart(): Promise<void> {
    if (this.asking || this.downloaded === null) return;
    this.asking = true;
    try {
      if (await this.ui.askRestart(this.downloaded)) this.updater.quitAndInstall(false, true);
    } finally {
      this.asking = false;
    }
  }
}
