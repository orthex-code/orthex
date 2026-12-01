/**
 * The browser agent's workspace: text files held in memory, keyed by workspace-relative path ("src/date.js").
 * It remembers the files as loaded, so it can list what changed and produce one patch of every edit.
 */
import { createTwoFilesPatch } from "diff";
import picomatch from "picomatch";

/** The root the model sees; paths given with it ("/project/src/a.js") are accepted. */
export const BROWSER_ROOT = "/project";

export class MemoryWorkspaceError extends Error {
  constructor(p: string) {
    super(`Path is outside the workspace or unsafe: ${p}`);
    this.name = "MemoryWorkspaceError";
  }
}

export class MemoryFs {
  private files = new Map<string, string>();
  private original = new Map<string, string>();

  constructor(files: Record<string, string>) {
    this.reset(files);
  }

  /** Replaces every file; the new set is the "as loaded" baseline for changed() and patch(). */
  reset(files: Record<string, string>): void {
    this.files = new Map();
    for (const [p, c] of Object.entries(files)) this.files.set(this.normalize(p), c);
    this.original = new Map(this.files);
  }

  /** Workspace-relative form of `p`, or MemoryWorkspaceError when it leaves the workspace. */
  normalize(p: string): string {
    let s = p.replace(/\\/g, "/");
    if (s === BROWSER_ROOT) return "";
    if (s.startsWith(`${BROWSER_ROOT}/`)) s = s.slice(BROWSER_ROOT.length + 1);
    if (s.startsWith("/") || /^[a-zA-Z]:/.test(s)) throw new MemoryWorkspaceError(p);
    const out: string[] = [];
    for (const part of s.split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") {
        if (!out.length) throw new MemoryWorkspaceError(p);
        out.pop();
      } else out.push(part);
    }
    return out.join("/");
  }

  /** Paths matching the glob (default every file), sorted. */
  list(pattern = "**/*"): string[] {
    const match = picomatch(pattern, { dot: true });
    return [...this.files.keys()].filter((f) => match(f)).sort();
  }

  read(p: string): string | undefined {
    return this.files.get(this.normalize(p));
  }

  write(p: string, content: string): void {
    this.files.set(this.normalize(p), content);
  }

  /** Paths whose content differs from the files as loaded, sorted. */
  changed(): string[] {
    return [...this.files.keys()].filter((f) => this.original.get(f) !== this.files.get(f)).sort();
  }

  /** One unified diff (git apply / patch -p1 style) of every changed file; "" when nothing changed. */
  patch(): string {
    return this.changed()
      .map((f) => {
        const before = this.original.get(f);
        const p = createTwoFilesPatch(before === undefined ? "/dev/null" : `a/${f}`, `b/${f}`, before ?? "", this.files.get(f) ?? "");
        // Drop the "====" separator line the diff package puts first.
        return p.replace(/^=+\n/, "");
      })
      .join("");
  }
}
