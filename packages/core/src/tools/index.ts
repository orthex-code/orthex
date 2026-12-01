import type { OrthexTool, View } from "../events";
import { runCommandTool } from "./command";
import { gitDiffTool, listFilesTool, readFileTool, searchTool } from "./read";
import { editFileTool, writeFileTool } from "./write";

export function toolsForView(view: View): OrthexTool[] {
  const read = [listFilesTool, readFileTool, searchTool];
  if (view === "read") return read;
  if (view === "review") return [...read, gitDiffTool];
  return [...read, editFileTool, writeFileTool, runCommandTool];
}
