import type { z } from "zod";
import type { PermissionMode, ProviderId } from "./config";

export type View = "read" | "code" | "review";

export type PermissionDetail =
  | { kind: "command"; command: string }
  | { kind: "edit"; path: string; diff: string };

export type AgentEvent =
  | { type: "user"; text: string }
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; name: string; summary: string }
  | { type: "tool_end"; id: string; ok: boolean; summary: string }
  | { type: "permission"; id: string; tool: string; detail: PermissionDetail }
  | { type: "permission_resolved"; id: string; answer: "yes" | "no" | "always" }
  | { type: "error"; message: string }
  | { type: "done"; reason: "stop" | "max_steps" | "interrupted" | "error" | "locked" }
  /** Wallet login (turn-independent: never part of a turn or the session history). */
  | { type: "login"; status: "waiting"; code: string; url: string }
  | { type: "login"; status: "ok"; wallet: string }
  | { type: "login"; status: "failed"; reason: string };

export type LoginEvent = Extract<AgentEvent, { type: "login" }>;

export interface ToolContext {
  root: string;
  signal: AbortSignal;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  summary: string;
  diff?: string;
}

export interface OrthexTool {
  name: string;
  description: string;
  kind: "read" | "edit" | "command";
  input: z.ZodType;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run(input: any, ctx: ToolContext): Promise<ToolResult>;
  /** Edit/command tools: compute what would happen without doing it, so the gate can show it. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prepare?(input: any, ctx: ToolContext): Promise<{ detail: PermissionDetail } | ToolResult>;
}

export interface CoreState {
  cwd: string;
  provider: ProviderId;
  model: string;
  keySet: boolean;
  gate: { ok: boolean; wallet?: string; reason?: string; dev?: boolean };
  mode: PermissionMode;
  view: View;
  busy: boolean;
  /** The permission cap of the running turn (e.g. an MCP task); null when idle or the turn has no cap. */
  turnMaxMode: PermissionMode | null;
  sessionId: string;
}
