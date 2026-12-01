/**
 * The agent loop for the CLI, the desktop app and MCP: agent-loop.ts with the Node file and shell tools.
 */
import { intentSummary as loopIntentSummary, runTurnWith, type RunTurnOptions, type Toolset } from "./agent-loop";
import { resolveInWorkspace, toWorkspaceRelative } from "./paths";
import { toolsForView } from "./tools/index";

export { DEFAULT_MAX_STEPS, describeModelError, redactKeys, runTurnWith, type RunTurnOptions, type Toolset } from "./agent-loop";

/** The Node tools, with paths resolved against the real workspace (symlinks included). */
export const nodeToolset: Toolset = {
  forView: toolsForView,
  relPath(root, p) {
    try {
      return toWorkspaceRelative(root, resolveInWorkspace(root, p));
    } catch {
      return p;
    }
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function intentSummary(name: string, input: any, root: string): string {
  return loopIntentSummary(name, input, root, nodeToolset.relPath);
}

export function runTurn(o: RunTurnOptions): ReturnType<typeof runTurnWith> {
  return runTurnWith({ ...o, toolset: nodeToolset });
}

