/** @orthex/core/browser: the live agent that runs in a browser tab (no Node, no shell). */
export { BrowserAgent, LOCKED_IN_BROWSER, OLLAMA_IN_BROWSER, type BrowserAgentOptions } from "./agent";
export { BROWSER_ROOT, MemoryFs, MemoryWorkspaceError } from "./memory-fs";
export { createBrowserModel, type BrowserModelFactory } from "./models";
export { SAMPLE_PROJECT } from "./sample-project";
export { memoryToolset } from "./tools";
