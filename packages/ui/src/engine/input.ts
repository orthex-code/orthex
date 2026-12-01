/**
 * Input bindings (all removed on dispose): pointer hover/click/drag/pinch/wheel with the lens-aware locate(),
 * global keyboard map, command input keys, debounced resize/reflow, hashchange, visibility.
 */
import { layoutForViewport, PALETTES } from "./config";
import { HOLDER_ACCESS, VIEWS, VIEW_IDS } from "./content";
import {
  chooseColor,
  interruptTurn,
  openColorPicker,
  openStory,
  previewColor,
  replayIntro,
  setView,
  skipIntro,
  startScan,
  toggleRaster,
  toggleSound,
} from "./actions";
import { runCommand } from "./commands";
import { currentList, escapeDialog, isDetailDialog, openDialog, pageDetail } from "./dialogs";
import type { Engine } from "./engine";
import { focusControl, hitTest, isOverWorld, setHover, spatialNeighbor, tabNeighbor } from "./focus";
import { focusCommand } from "./layout";
import { openLink } from "./widgets";
import { agentDialogKey, keyEntryOpen, pageAgentDialog } from "../screens/agent-dialogs";
import { scrollSession, sessionRect, sessionShown } from "../screens/session-screen";

/** PgUp / PgDn (dir -1 / 1): agent dialog pages, then the transcript, then the detail and list dialogs. */
function pageKey(E: Engine, dir: number) {
  const s = E.state;
  if (pageAgentDialog(E, dir)) return;
  if (!s.dialog && sessionShown(E)) scrollSession(E, dir);
  else if (isDetailDialog(s.dialog)) pageDetail(E, dir);
  else if (s.dialog === "list" || s.dialog === "saved") {
    s.listPage = Math.max(0, Math.min(Math.ceil(currentList(E).length / 4) - 1, s.listPage + dir));
    s.selection = s.listPage * 4;
    s.pendingFocus = "@list";
    s.detailStart = performance.now();
  }
}

export function bindInput(E: Engine) {
  const canvas = E.dom.canvas;
  const input = E.dom.input;
  const s = E.state;

  E.listen(canvas, "pointermove", (e: PointerEvent) => {
    const term = E.term;
    const p = term.locate(e.clientX, e.clientY);
    term.targetPointer.set(E.reduced ? 0 : p.u, E.reduced ? 0 : p.v);
    if (E.activePointers.has(e.pointerId)) E.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const drag = E.drag;
    if (drag) {
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      if (E.activePointers.size === 2) {
        const pts = [...E.activePointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (drag.pinch) {
          term.world.targetDistance = Math.max(9, Math.min(30, term.world.targetDistance - (dist - drag.pinch) * 0.035));
          term.world.hasZoomed = true;
        }
        drag.pinch = dist;
        drag.moved = 100;
      } else if (drag.region?.range) {
        const r = drag.region;
        r.onChange!(Math.max(0, Math.min(1, (p.x - r.x - 1) / (r.w - 2))));
      } else if (drag.world) {
        term.world.targetYaw -= dx * 0.009;
        term.world.targetPitch = Math.max(0.14, Math.min(1.16, term.world.targetPitch + dy * 0.005));
        term.world.dragging = true;
      }
      return;
    }
    const hit = hitTest(E, p);
    setHover(E, hit?.id || null);
    canvas.style.cursor = hit ? "pointer" : isOverWorld(E, p) ? "grab" : "default";
  });

  E.listen(canvas, "pointerdown", (e: PointerEvent) => {
    if (!s.ready) {
      skipIntro(E);
      return;
    }
    const p = E.term.locate(e.clientX, e.clientY);
    const hit = hitTest(E, p);
    s.keyboard = false;
    if (hit) {
      s.focus = hit.id;
      s.hoverStart = performance.now();
      previewColor(E, hit.id);
    }
    E.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
    E.drag = { region: hit, world: isOverWorld(E, p), lastX: e.clientX, lastY: e.clientY, moved: 0 };
    if (hit?.range) hit.onChange!(Math.max(0, Math.min(1, (p.x - hit.x - 1) / (hit.w - 2))));
  });

  E.listen(canvas, "pointerup", (e: PointerEvent) => {
    E.activePointers.delete(e.pointerId);
    const drag = E.drag;
    if (drag && drag.moved < 7 && drag.region && !drag.region.range) {
      E.audio.tick();
      drag.region.callback();
    }
    E.drag = null;
    E.term.world.dragging = false;
  });

  const cancel = () => {
    E.activePointers.clear();
    E.drag = null;
    E.term.world.dragging = false;
  };
  E.listen(canvas, "pointercancel", cancel);
  E.listen(canvas, "lostpointercapture", () => {
    if (E.activePointers.size === 0) cancel();
  });
  E.listen(canvas, "pointerleave", () => {
    setHover(E, null);
    E.term.targetPointer.set(0, 0);
  });
  E.listen(
    canvas,
    "wheel",
    (e: WheelEvent) => {
      const p = E.term.locate(e.clientX, e.clientY);
      const r = sessionRect(E);
      if (!s.dialog && sessionShown(E) && p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) {
        e.preventDefault();
        scrollSession(E, e.deltaY > 0 ? 1 : -1, 3);
      } else if (isOverWorld(E, p)) {
        e.preventDefault();
        E.term.world.zoom(e.deltaY > 0 ? 1 : -1);
      }
    },
    { passive: false },
  );

  E.listen(input, "focus", () => (s.commandFocused = true));
  E.listen(input, "blur", () => (s.commandFocused = false));
  E.listen(input, "keydown", (e: KeyboardEvent) => {
    if (e.key === "Tab") {
      e.preventDefault();
      s.keyboard = true;
      focusControl(E, tabNeighbor(E.regions, "command", e.shiftKey));
    }
    if (e.key === "Enter") {
      e.preventDefault();
      runCommand(E, input.value);
    }
    if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      pageKey(E, e.key === "PageDown" ? 1 : -1);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      // Setup open: Esc leaves it (the typed key is dropped). Otherwise Esc stops a running turn.
      if (keyEntryOpen(E)) escapeDialog(E);
      else interruptTurn(E);
      input.blur();
      canvas.focus();
    }
    if (keyEntryOpen(E)) {
      // Setup focuses the command line, so 1-5 pick the provider here while nothing is typed yet.
      if (!input.value && /^[1-5]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        agentDialogKey(E, e.key, e.repeat);
      }
      // No history recall into the key field.
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      s.historyIndex = Math.max(0, s.historyIndex - 1);
      input.value = s.commandHistory[s.historyIndex] || "";
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      s.historyIndex = Math.min(s.commandHistory.length, s.historyIndex + 1);
      input.value = s.commandHistory[s.historyIndex] || "";
    }
  });

  E.listen(document, "keydown", (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target === input) return;
    if (!s.ready) {
      if (["Enter", " ", "Escape"].includes(e.key)) {
        e.preventDefault();
        s.keyboard = true;
        skipIntro(E);
      }
      if (e.key === "Tab") {
        e.preventDefault();
        s.keyboard = true;
        focusControl(E, "boot-skip");
      }
      return;
    }
    const key = e.key;
    const lower = key.toLowerCase();
    if (key === "Escape") {
      e.preventDefault();
      s.keyboard = true;
      if (s.dialog) escapeDialog(E);
      else if (!interruptTurn(E)) focusControl(E, s.view);
      return;
    }
    if (key === "Tab") {
      e.preventDefault();
      s.keyboard = true;
      focusControl(E, tabNeighbor(E.regions, s.focus, e.shiftKey));
      return;
    }
    const focused = E.regions.find((r) => r.id === s.focus);
    if (key === "Enter" || key === " ") {
      e.preventDefault();
      s.keyboard = true;
      if (e.repeat) return;
      (focused || E.regions.find((r) => r.id === s.view) || E.regions[0])?.callback();
      E.audio.tick();
      return;
    }
    if (key.startsWith("Arrow")) {
      e.preventDefault();
      s.keyboard = true;
      const world = E.term.world;
      if (e.shiftKey && !s.dialog) {
        if (key === "ArrowLeft") world.targetYaw += 0.16;
        if (key === "ArrowRight") world.targetYaw -= 0.16;
        if (key === "ArrowUp") world.targetPitch = Math.min(1.16, world.targetPitch + 0.08);
        if (key === "ArrowDown") world.targetPitch = Math.max(0.14, world.targetPitch - 0.08);
      } else if (focused?.range && (key === "ArrowLeft" || key === "ArrowRight"))
        focused.onChange!(Math.max(0, Math.min(1, focused.value! + (key === "ArrowRight" ? 0.05 : -0.05))));
      else focusControl(E, spatialNeighbor(E.regions, s.focus, key));
      return;
    }
    if (key === "Home" || key === "End") {
      e.preventDefault();
      s.keyboard = true;
      if (focused?.range) focused.onChange!(key === "Home" ? 0 : 1);
      else focusControl(E, E.regions[key === "Home" ? 0 : E.regions.length - 1]?.id);
      return;
    }
    if (key === "PageDown" || key === "PageUp") {
      e.preventDefault();
      pageKey(E, key === "PageDown" ? 1 : -1);
      return;
    }
    if (s.dialog && agentDialogKey(E, key, e.repeat)) {
      e.preventDefault();
      s.keyboard = true;
      return;
    }
    if (s.dialog === "colors" && /^[1-9]$/.test(key) && PALETTES[Number(key) - 1]) {
      e.preventDefault();
      chooseColor(E, PALETTES[Number(key) - 1].id);
      return;
    }
    if (s.dialog === "config") {
      if (lower === "b") {
        e.preventDefault();
        replayIntro(E);
      }
      if (lower === "c") {
        e.preventDefault();
        openColorPicker(E);
      }
      if (lower === "m") {
        e.preventDefault();
        void toggleSound(E);
      }
      return;
    }
    if (s.dialog) return;
    const viewKey = ({ 1: VIEW_IDS[0], 2: VIEW_IDS[1], 3: VIEW_IDS[2] } as Record<string, (typeof VIEW_IDS)[number]>)[key];
    if (viewKey) {
      e.preventDefault();
      s.keyboard = true;
      setView(E, viewKey);
      focusControl(E, viewKey);
      return;
    }
    const map: Record<string, () => void> = {
      4: () => openDialog(E, "free", HOLDER_ACCESS),
      5: () => openDialog(E, "config"),
      "?": () => openDialog(E, "help"),
      F1: () => openDialog(E, "help"),
      "/": () => focusCommand(E),
      c: () => openColorPicker(E),
      u: () => openStory(E),
      e: () => openDialog(E, "list"),
      a: () => openDialog(E, "overview"),
      g: () => openLink(E, "start"),
      m: () => void toggleSound(E),
      t: () => toggleRaster(E),
      b: () => replayIntro(E),
      s: () => startScan(E),
      r: () => {
        E.term.world.reset();
        E.log("View reset. Shift + arrows rotates the image.");
      },
      "+": () => E.term.world.zoom(-1),
      "=": () => E.term.world.zoom(-1),
      "-": () => E.term.world.zoom(1),
    };
    const action = map[key] || map[lower];
    if (action) {
      e.preventDefault();
      s.keyboard = true;
      if (!e.repeat) action();
    }
  });

  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  E.cleanups.push(() => clearTimeout(resizeTimer));
  E.listen(window, "resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (E.disposed) return;
      if (s.commandFocused && window.innerWidth < 700) return;
      const layout = layoutForViewport();
      s.mobile = layout.mobile;
      if (E.term.grid.cols !== layout.cols) {
        E.term.reflow(layout.cols, layout.rows, layout.worldRect);
        E.a11ySignature = "";
      } else E.term.resizeCanvas();
    }, 100);
  });
  E.listen(window, "hashchange", () => {
    const hash = location.hash.slice(1);
    const view = VIEW_IDS.find((id) => VIEWS[id].slug === hash);
    if (view) setView(E, view);
  });
  E.listen(document, "visibilitychange", () => {
    const ctx = E.audio.ctx;
    if (ctx && s.sound) {
      if (document.hidden) void ctx.suspend();
      else ctx.resume().catch(() => {});
    }
  });
}
