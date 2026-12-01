import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { UpdateController, updatesEnabled, type UpdateUi, type Updater } from "../src/updates";

class FakeUpdater extends EventEmitter implements Updater {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  checks = 0;
  installs: Array<[boolean, boolean]> = [];
  /** What the next check does: emit these events, or throw. */
  next: { events?: Array<[string, unknown?]>; error?: Error } = { events: [["update-not-available"]] };

  async checkForUpdates(): Promise<unknown> {
    this.checks++;
    if (this.next.error) throw this.next.error;
    for (const [name, arg] of this.next.events ?? []) this.emit(name, arg);
    return null;
  }

  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void {
    this.installs.push([isSilent, isForceRunAfter]);
  }
}

function fakeUi(restartAnswer = true): UpdateUi & { infos: string[]; asks: string[] } {
  const infos: string[] = [];
  const asks: string[] = [];
  return {
    infos,
    asks,
    info: vi.fn(async (message: string) => {
      infos.push(message);
    }),
    askRestart: vi.fn(async (version: string) => {
      asks.push(version);
      return restartAnswer;
    }),
  };
}

describe("updatesEnabled", () => {
  it("is on only in a packaged app", () => {
    expect(updatesEnabled(true, {})).toBe(true);
    expect(updatesEnabled(false, {})).toBe(false);
  });

  it("is off when ORTHEX_NO_UPDATE=1", () => {
    expect(updatesEnabled(true, { ORTHEX_NO_UPDATE: "1" })).toBe(false);
    expect(updatesEnabled(true, { ORTHEX_NO_UPDATE: "0" })).toBe(true);
  });
});

describe("UpdateController", () => {
  it("downloads by itself and installs on quit", () => {
    const u = new FakeUpdater();
    new UpdateController(u, fakeUi());
    expect(u.autoDownload).toBe(true);
    expect(u.autoInstallOnAppQuit).toBe(true);
  });

  it("a background check with no update says nothing", async () => {
    const u = new FakeUpdater();
    const ui = fakeUi();
    await new UpdateController(u, ui).check(false);
    expect(u.checks).toBe(1);
    expect(ui.infos).toEqual([]);
  });

  it("a background check that fails says nothing", async () => {
    const u = new FakeUpdater();
    u.next = { error: new Error("offline") };
    const ui = fakeUi();
    await new UpdateController(u, ui).check(false);
    expect(ui.infos).toEqual([]);
  });

  it("a manual check reports no update, a download in progress, or the error", async () => {
    const u = new FakeUpdater();
    const ui = fakeUi();
    const c = new UpdateController(u, ui);
    await c.check(true);
    u.next = { events: [["update-available", { version: "0.2.0" }]] };
    await c.check(true);
    u.next = { error: new Error("offline") };
    await c.check(true);
    expect(ui.infos).toEqual([
      "Orthex is up to date.",
      "Orthex 0.2.0 is downloading. You will be asked to restart when it is ready.",
      "Could not check for updates.\n\noffline",
    ]);
  });

  it("asks once when an update is downloaded and restarts on yes", async () => {
    const u = new FakeUpdater();
    const ui = fakeUi(true);
    new UpdateController(u, ui);
    u.emit("update-downloaded", { version: "0.2.0" });
    u.emit("update-downloaded", { version: "0.2.0" });
    await vi.waitFor(() => expect(u.installs).toEqual([[false, true]]));
    expect(ui.asks).toEqual(["0.2.0"]);
  });

  it("on later it installs on the next quit instead", async () => {
    const u = new FakeUpdater();
    const ui = fakeUi(false);
    new UpdateController(u, ui);
    u.emit("update-downloaded", { version: "0.2.0" });
    await vi.waitFor(() => expect(ui.asks).toEqual(["0.2.0"]));
    expect(u.installs).toEqual([]);
  });

  it("a manual check after the download asks to restart instead of downloading again", async () => {
    const u = new FakeUpdater();
    const ui = fakeUi(false);
    const c = new UpdateController(u, ui);
    u.emit("update-downloaded", { version: "0.2.0" });
    await vi.waitFor(() => expect(ui.asks).toEqual(["0.2.0"]));
    await c.check(true);
    expect(u.checks).toBe(0);
    expect(ui.asks).toEqual(["0.2.0", "0.2.0"]);
  });

  it("an error event during a background download is ignored", () => {
    const u = new FakeUpdater();
    const ui = fakeUi();
    new UpdateController(u, ui);
    expect(() => u.emit("error", new Error("network"))).not.toThrow();
    expect(ui.infos).toEqual([]);
  });
});
