/** View switch, agent events and agent state, colour preview/commit, intro skip/replay, raster/rotation/sound/scan, restore defaults. */
import type { AgentEvent, PermissionMode, View } from "@orthex/core";
import { DEFAULT_COLOR, PALETTES } from "./config";
import { AGENT_COPY, VIEWS, VIEW_SCENES } from "./content";
import { closeDialog, openDialog } from "./dialogs";
import { trackAgentEvent } from "../screens/agent-dialogs";
import type { DialogId, Engine } from "./engine";
import { replaceUrl } from "./url";

/** Switches the screen to a view (menu, copy, 3D scene, URL hash) without telling the core. */
export function applyView(E: Engine, view: View) {
  const s = E.state;
  if (!VIEWS[view] || s.view === view) return false;
  s.view = view;
  s.category = VIEWS[view].category;
  s.pageStart = performance.now();
  E.term.world.setMode(VIEW_SCENES[view]);
  E.term.worldVisibility = s.dialog ? 0 : 1;
  // keep the query and Next's router state; only the hash changes
  replaceUrl((url) => {
    url.hash = VIEWS[view].slug;
  });
  return true;
}

/** User-chosen view: switches the screen and sets the core's view (which picks the tool set). */
export function setView(E: Engine, view: View) {
  if (!VIEWS[view]) return;
  const changed = applyView(E, view);
  if (E.client.state()?.view !== view) E.client.set({ view });
  if (!changed) return;
  E.log(`${VIEWS[view].name} ${VIEWS[view].field}`);
  E.audio.tick();
}

/** Agent events feed the session transcript and the permission queue; errors also go to the status line. */
export function onAgentEvent(E: Engine, e: AgentEvent) {
  E.transcript.apply(e);
  trackAgentEvent(E, e);
  if (e.type === "error") E.log(`! ${e.message}`);
}

/**
 * The 3D field reacts to the agent: it rotates while a turn runs and returns to the user's Y-rotation setting
 * (state.auto) when it ends. Same switch the rotation toggle uses; the user's setting itself is not changed.
 */
export function followAgentState(E: Engine, busy: boolean) {
  E.term.world.auto = busy || E.state.auto;
}

/** Warns on the status line whenever the permission mode becomes full (after every hello, and on /mode full). */
export function followAgentMode(E: Engine, mode: PermissionMode) {
  const was = E.agent.mode;
  E.agent.mode = mode;
  if (mode === "full" && was !== "full") E.log(AGENT_COPY.fullMode);
}

/** Esc while a turn runs: ask the core to stop it. False when nothing is running. */
export function interruptTurn(E: Engine): boolean {
  if (!E.client.state()?.busy) return false;
  E.client.interrupt();
  E.log(AGENT_COPY.interrupt);
  return true;
}

export function toggleRotation(E: Engine) {
  E.state.auto = !E.state.auto;
  E.term.world.auto = E.state.auto;
  E.log(E.state.auto ? "Continuous Y rotation on." : "Y rotation paused. Drag the 3D field to explore.");
  E.audio.tick();
}

export function commitColor(E: Engine, id: string) {
  const p = PALETTES.find((x) => x.id === id);
  if (!p) return;
  E.state.color = id;
  E.state.colorPreview = null;
  E.term.setColor(p, true);
  E.log(`${p.label} phosphor selected.`);
  E.audio.tick();
}

export function previewColor(E: Engine, regionId: string | null) {
  const s = E.state;
  if (s.dialog !== "colors" || s.dialogClosing || !regionId?.startsWith("color-")) return;
  const p = PALETTES.find((x) => `color-${x.id}` === regionId);
  if (!p || s.colorPreview === p.id) return;
  s.colorPreview = p.id;
  E.term.setColor(p, true);
  E.dom.status.textContent = `${p.label} live preview. Enter keeps it; Escape restores ${s.color}.`;
}

export function activeColor(E: Engine) {
  return E.state.colorPreview || E.state.color;
}

export function openColorPicker(E: Engine) {
  E.state.colorPreview = null;
  E.state.colorReturn = E.state.dialog;
  openDialog(E, "colors");
}

export function closeColorPicker(E: Engine) {
  const s = E.state;
  const back: DialogId | null = s.colorReturn;
  const origin = s.modalOrigin;
  s.colorReturn = null;
  s.colorPreview = null;
  E.term.setColor(PALETTES.find((p) => p.id === s.color)!, true);
  closeDialog(E, () => {
    if (back) {
      openDialog(E, back);
      s.modalOrigin = origin;
      if (back === "config") s.pendingFocus = "config-color";
    }
  });
}

export function chooseColor(E: Engine, id: string) {
  commitColor(E, id);
  closeColorPicker(E);
}

export function openStory(E: Engine) {
  openDialog(E, "usp", VIEWS[E.state.view].story);
}

export function skipIntro(E: Engine) {
  const s = E.state;
  if (s.phase === "intro") E.intro.skip(performance.now());
  else if (s.phase === "reveal") s.revealAt = performance.now() - 1100;
}

export function replayIntro(E: Engine) {
  const s = E.state;
  s.dialog = null;
  s.dialogClosing = 0;
  E.afterDialogClose = null;
  E.dom.input.blur();
  s.commandFocused = false;
  s.phase = E.reduced ? "ready" : "intro";
  s.ready = E.reduced;
  s.revealAt = 0;
  s.focus = null;
  s.pendingFocus = null;
  E.intro.reset();
  E.term.worldVisibility = 0;
  E.term.visibility = 0;
  E.term.started = performance.now();
  document.body.dataset.ready = String(E.reduced);
  E.dom.canvas.focus({ preventScroll: true });
  E.log(
    E.reduced
      ? "Introduction is skipped because reduced motion is enabled."
      : "Signal genesis. Enter or Escape skips the introduction.",
  );
}

export function toggleRaster(E: Engine) {
  E.state.mosaic = !E.state.mosaic;
  E.term.targetMosaic = E.state.mosaic ? 1 : 0;
  E.log(`Raster: ${E.state.mosaic ? "character blocks" : "ASCII characters"}.`);
  E.audio.tick();
}

export function setRaster(E: Engine, mosaic: boolean) {
  E.state.mosaic = mosaic;
  E.term.targetMosaic = mosaic ? 1 : 0;
  E.log(mosaic ? "Character block raster on." : "ASCII character raster on.");
}

export function restoreDisplayDefaults(E: Engine) {
  const s = E.state;
  s.gain = 1;
  s.lens = 0.11;
  s.glow = 0.9;
  s.crt = true;
  s.mosaic = false;
  s.auto = !E.reduced;
  E.term.gain = 1;
  E.term.curvature = 0.11;
  E.term.crt = 1;
  E.term.targetMosaic = 0;
  E.term.world.auto = s.auto;
  E.term.glow = 0.9;
  commitColor(E, DEFAULT_COLOR);
  E.term.world.reset();
  E.log("Orange phosphor and original display settings restored.");
  E.audio.tick();
}

export function startScan(E: Engine) {
  const s = E.state;
  if (s.scanning) return;
  s.scanning = true;
  s.scanProgress = 0;
  E.term.world.startScan();
  E.log("Sweeping the visual field.");
  E.audio.tick("scan");
}

export function onScanProgress(E: Engine, p: number) {
  E.state.scanProgress = p;
  E.term.compositeUniforms.uScan.value = p;
}

export function onScanComplete(E: Engine) {
  E.state.scanning = false;
  E.state.scanCount++;
  E.term.compositeUniforms.uScan.value = -1;
  E.log("Field sweep complete. Your model. Your key. Your repo.");
  E.audio.tick("scan");
}

export async function toggleSound(E: Engine) {
  try {
    E.state.sound = await E.audio.toggle();
    E.log(E.state.sound ? "Ambient audio on." : "Ambient audio off.");
  } catch {
    E.log("Audio is unavailable in this browser.");
  }
}
