/**
 * Accessibility mirror: one real <button>/<a data-action=id> per canvas hit region (rebuilt only when the
 * id:label:value signature changes), DOM focus <-> canvas focus sync, pendingFocus resolution, and
 * #accessible-copy with the current screen text. #accessible-status is written by Engine.log().
 */
import { PALETTES } from "./config";
import { BRAND, OVERVIEW, VIEWS, homeStatus } from "./content";
import { activeColor, previewColor } from "./actions";
import { currentList, detailText, isDetailDialog } from "./dialogs";
import type { Engine } from "./engine";
import { focusControl } from "./focus";
import { agentDialogCopy, isAgentDialog } from "../screens/agent-dialogs";

const SHORTCUTS: Record<string, string> = {
  read: "1",
  code: "2",
  review: "3",
  free: "4",
  config: "5",
  color: "C",
  story: "U",
  examples: "E",
  overview: "A",
  start: "G",
  help: "?",
  close: "Escape",
  "perm-yes": "Y",
  "perm-no": "N",
  "perm-always": "A",
};

/** How much of the transcript the screen-reader copy carries (the newest lines). */
const COPY_TRANSCRIPT_LINES = 40;

export function syncAccessibility(E: Engine) {
  const s = E.state;
  const regions = E.regions;
  const controls = E.dom.controls;
  const lostFocus = s.focus && !regions.some((r) => r.id === s.focus);
  const signature = regions.map((r) => `${r.id}:${r.label}:${r.range ? r.value : ""}`).join("|");
  if (signature !== E.a11ySignature) {
    E.a11ySignature = signature;
    const ids = new Set(regions.map((r) => r.id));
    for (const child of [...controls.children] as HTMLElement[]) if (!ids.has(child.dataset.action!)) child.remove();
    for (const r of regions) {
      let el = controls.querySelector<HTMLElement>(`[data-action="${CSS.escape(r.id)}"]`);
      if (!el) {
        const node: HTMLElement = document.createElement(r.href ? "a" : "button");
        el = node;
        node.dataset.action = r.id;
        if (r.href && node instanceof HTMLAnchorElement) {
          node.href = r.href;
          node.target = "_blank";
          node.rel = "noopener noreferrer";
        }
        node.addEventListener("focus", () => {
          s.focus = node.dataset.action!;
          s.hoverStart = performance.now();
          previewColor(E, node.dataset.action!);
        });
        node.addEventListener("blur", () => {
          if (s.focus === node.dataset.action) s.focus = null;
        });
        node.addEventListener("click", (ev) => {
          ev.preventDefault();
          E.regions.find((x) => x.id === node.dataset.action)?.callback();
        });
        node.addEventListener("keydown", (ev) => {
          const region = E.regions.find((x) => x.id === node.dataset.action);
          if (region?.range && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
            ev.preventDefault();
            ev.stopPropagation();
            region.onChange!(
              ev.key === "Home"
                ? 0
                : ev.key === "End"
                  ? 1
                  : Math.max(0, Math.min(1, region.value! + (ev.key === "ArrowRight" ? 0.05 : -0.05))),
            );
          }
        });
        controls.append(node);
      }
      el.textContent = r.label;
      if (SHORTCUTS[r.id]) el.setAttribute("aria-keyshortcuts", SHORTCUTS[r.id]);
      if (r.range) {
        el.setAttribute("role", "slider");
        el.setAttribute("aria-valuemin", "0");
        el.setAttribute("aria-valuemax", "100");
        el.setAttribute("aria-valuenow", String(Math.round((r.value ?? 0) * 100)));
        el.setAttribute("aria-label", r.label);
      }
    }
  }
  if (s.pendingFocus && regions.length && !s.dialogClosing) {
    let target = s.pendingFocus;
    if (target === "@list") target = regions.find((r) => r.id.startsWith("case-"))?.id || "saved-list";
    if (target === "@detail") target = regions.some((r) => r.id === "detail-next") ? "detail-next" : "detail-return";
    if (!regions.some((r) => r.id === target)) target = regions.find((r) => r.id === s.view)?.id || regions[0].id;
    focusControl(E, target);
  } else if (lostFocus && regions.length && s.ready && !s.dialogClosing)
    focusControl(E, regions.find((r) => r.id === s.view)?.id || regions[0].id);

  const view = VIEWS[s.view];
  const status = homeStatus(E.client.state(), 200)
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
  const session = E.transcript
    .lines(80)
    .slice(-COPY_TRANSCRIPT_LINES)
    .map((l) => l.text)
    .join("\n");
  const copy = s.ready
    ? isAgentDialog(s.dialog)
      ? agentDialogCopy(E)
      : isDetailDialog(s.dialog) && s.dialog !== "overview" && s.message
      ? `${s.message.title}\n${detailText(s.message)}`
      : s.dialog === "overview"
        ? `${OVERVIEW.title}\n${OVERVIEW.body}`
        : s.dialog === "colors"
          ? `Choose one phosphor color: ${PALETTES.map((p) => p.label).join(", ")}. Live preview: ${activeColor(E)}. Hover, arrow keys or Tab recolor the interface immediately. Click or Enter keeps the color. Escape restores ${s.color}.`
          : s.dialog === "list" || s.dialog === "saved"
            ? currentList(E)
                .map((e) => `${e.title}\n${e.teaser}`)
                .join("\n\n")
            : `Orthex (${BRAND.ticker}). An AI coding agent that runs in your project folder with your own model key.\n${status}\n${session ? `Session:\n${session}` : `${view.name} ${view.field}\n${view.story.body}`}\nArrow keys select controls. Enter opens them. Shift with arrow keys rotates the image. Type in the command line to ask the agent; /HELP lists commands. Escape stops a running turn; Page Up and Page Down scroll the session.`
    : "Abstract ASCII signal-genesis introduction. Press Enter or Escape to skip.";
  if (copy !== E.a11yCopyCache) {
    E.a11yCopyCache = copy;
    E.dom.copy.textContent = copy;
  }
}
