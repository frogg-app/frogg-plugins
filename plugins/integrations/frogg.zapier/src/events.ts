// Payloads sent to the event hook, and argument parsing for agent tools. Pure, unit-tested.
import type { PluginAgentSummary, PluginDiffStat } from "@frogg/plugin-api";
import { MAX_PAYLOAD } from "./api.ts";

export class ToolError extends Error {}

export interface EventInput {
  type: "agent.finished" | "agent.error" | "agent.permission" | "session.summary" | "test";
  agent?: PluginAgentSummary;
  diff?: PluginDiffStat | null;
  message?: string | null;
  host?: string;
}

export const MAX_MESSAGE = 4000;

/** Flat object so Zap steps can map fields directly. */
export function buildEvent(e: EventInput, includeMessage: boolean, now = new Date()): Record<string, string | number | null> {
  const a = e.agent;
  const out: Record<string, string | number | null> = {
    event: e.type,
    at: now.toISOString(),
    host: e.host ?? null,
    agent_id: a?.id ?? null,
    agent_title: a?.title ?? null,
    agent_status: a?.status ?? null,
    provider: a?.provider ?? null,
    model: a?.model ?? null,
    branch: a?.branch ?? null,
    additions: e.diff?.additions ?? null,
    deletions: e.diff?.deletions ?? null,
  };
  if (includeMessage && e.message) out.message = e.message.length > MAX_MESSAGE ? e.message.slice(0, MAX_MESSAGE) + "…" : e.message;
  return out;
}

export function parseTrigger(p: unknown, allowed: string[]): { hook: string; payload: Record<string, unknown> } {
  const o = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  if (typeof o.hook !== "string" || !o.hook.trim()) throw new ToolError("hook is required");
  const hook = o.hook.trim().toLowerCase();
  if (!allowed.includes(hook))
    throw new ToolError(allowed.length ? `hook "${hook}" is not allowed; allowed: ${allowed.join(", ")}` : "The host owner has not allowed agents to trigger Zaps (Zapier settings → Let agents trigger Zaps, Hooks agents may trigger).");
  const payload = o.payload ?? {};
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new ToolError("payload must be a JSON object");
  if (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD) throw new ToolError("payload exceeds 64 KB");
  return { hook, payload: payload as Record<string, unknown> };
}
