import type { View } from "./events";

export const ORTHEX_MD_LIMIT = 20_000;

const VIEW_POLICY: Record<View, string> = {
  read: "You are in the read view: you may only list, read and search files. Editing files and running commands are not available.",
  code: "You are in the code view: you may list, read, search, edit and write files and run shell commands. Edits and commands may need the user's approval first.",
  review:
    "You are in the review view: you may list, read and search files and inspect the git diff. Editing files and running commands are not available.",
};

const NO_SHELL_CODE =
  "You are in the code view: you may list, read, search, edit and write files. Edits may need the user's approval first.";
const NO_SHELL =
  "This session runs in the user's browser: there is no shell and no run_command tool. If the user needs a command run (tests, installs, git), say so and suggest the Orthex CLI or desktop app.";

/** `shell: false` is the browser agent: no run_command tool exists there. */
export function buildSystemPrompt(o: { root: string; view: View; os: string; orthexMd?: string; shell?: boolean }): string {
  const shell = o.shell ?? true;
  const lines = [
    "You are Orthex, a coding agent working in the user's project from a terminal.",
    `Workspace root: ${o.root}`,
    `Operating system: ${o.os}`,
    "All file paths are relative to the workspace root. You cannot read, edit or touch files outside the workspace root; tools refuse such paths, symlinks included.",
    shell || o.view !== "code" ? VIEW_POLICY[o.view] : NO_SHELL_CODE,
    ...(shell ? [] : [NO_SHELL]),
    "If the user declines a tool call, do not retry it unchanged; ask or take another approach.",
    "Be concise. Explain what you changed and why.",
  ];
  let prompt = lines.join("\n");
  if (o.orthexMd?.trim()) {
    prompt += `\n\nProject instructions from ORTHEX.md:\n${o.orthexMd.slice(0, ORTHEX_MD_LIMIT)}`;
  }
  return prompt;
}
