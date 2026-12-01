import type { PermissionMode } from "./config";
import type { AgentEvent, OrthexTool, PermissionDetail } from "./events";

export type { PermissionMode } from "./config";

export type PermissionAnswer = "yes" | "no" | "always";

const MODE_RANK: Record<PermissionMode, number> = { ask: 0, "auto-edit": 1, full: 2 };

/** The stricter of two modes (order: ask < auto-edit < full; stricter = lower). */
export function stricterMode(a: PermissionMode, b: PermissionMode): PermissionMode {
  return MODE_RANK[a] <= MODE_RANK[b] ? a : b;
}

/** A workspace-relative path inside a `.git` directory (hooks and config there can run code). */
export function isGitPath(p: string): boolean {
  return p.split(/[\/]/).some((s) => s.toLowerCase() === ".git");
}

/** Whether a call must be asked. With `detail`, auto-edit still asks for edits under `.git/`. */
export function needsAsk(mode: PermissionMode, kind: OrthexTool["kind"], detail?: PermissionDetail): boolean {
  if (kind === "read") return false;
  if (mode === "full") return false;
  if (mode === "auto-edit") return kind === "command" || (detail?.kind === "edit" && isGitPath(detail.path));
  return true;
}

type OpenRequest = {
  event: Extract<AgentEvent, { type: "permission" }>;
  kind: OrthexTool["kind"];
  allowAlways: boolean;
  resolve: (a: PermissionAnswer) => void;
};

export class PermissionGate {
  private open = new Map<string, OpenRequest>();
  private alwaysEdit = false;
  private alwaysCommands = new Set<string>();
  private seq = 0;

  constructor(private emit: (e: AgentEvent) => void) {}

  /**
   * `allowAlways: false` (capped remote turns) neither reads stored allowances nor stores a new one:
   * an "always" answer then counts as "yes" for this request only.
   */
  request(
    tool: string,
    detail: PermissionDetail,
    mode: PermissionMode,
    kind: OrthexTool["kind"],
    opts: { allowAlways?: boolean } = {},
  ): Promise<PermissionAnswer> {
    const allowAlways = opts.allowAlways ?? true;
    if (!needsAsk(mode, kind, detail)) return Promise.resolve("yes");
    if (!allowAlways) return this.ask(tool, detail, kind, false);
    // "Always" for edits never covers `.git/`: those are asked every time.
    if (kind === "edit" && this.alwaysEdit && !(detail.kind === "edit" && isGitPath(detail.path))) {
      return Promise.resolve("always");
    }
    if (kind === "command" && detail.kind === "command" && this.alwaysCommands.has(detail.command)) {
      return Promise.resolve("always");
    }
    return this.ask(tool, detail, kind, true);
  }

  private ask(tool: string, detail: PermissionDetail, kind: OrthexTool["kind"], allowAlways: boolean): Promise<PermissionAnswer> {
    const id = `p${++this.seq}`;
    const event: OpenRequest["event"] = { type: "permission", id, tool, detail };
    return new Promise<PermissionAnswer>((resolve) => {
      this.open.set(id, { event, kind, allowAlways, resolve });
      this.emit(event);
    });
  }

  answer(id: string, a: PermissionAnswer): boolean {
    const req = this.open.get(id);
    if (!req) return false;
    this.open.delete(id);
    if (a === "always" && !req.allowAlways) a = "yes";
    if (a === "always") {
      if (req.kind === "edit") this.alwaysEdit = true;
      else if (req.event.detail.kind === "command") this.alwaysCommands.add(req.event.detail.command);
    }
    this.emit({ type: "permission_resolved", id, answer: a });
    req.resolve(a);
    return true;
  }

  pending(): AgentEvent[] {
    return [...this.open.values()].map((r) => r.event);
  }

  cancelAll(): void {
    for (const id of [...this.open.keys()]) this.answer(id, "no");
  }

  /** Forgets every "always" answer (a new or resumed session starts asking again). */
  resetAllowances(): void {
    this.alwaysEdit = false;
    this.alwaysCommands.clear();
  }
}
