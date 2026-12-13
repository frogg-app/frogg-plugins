// Argument parsing, channel policy and message formatting. Pure, so it is unit-tested directly.
import { isChannelId, normalizeChannel } from "./config.ts";
import type { Channel, Message } from "./api.ts";

export class ToolError extends Error {}

type Obj = Record<string, unknown>;
const obj = (p: unknown): Obj => (p && typeof p === "object" && !Array.isArray(p) ? (p as Obj) : {});
function reqStr(o: Obj, k: string): string {
  const v = o[k];
  if (typeof v !== "string" || !v.trim()) throw new ToolError(`${k} is required`);
  return v.trim();
}
const TS = /^\d{6,}\.\d{1,6}$/;
function optTs(o: Obj, k: string): string | undefined {
  const v = o[k];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !TS.test(v)) throw new ToolError(`${k} must be a Slack ts like 1712345678.123456`);
  return v;
}

export function parseRead(p: unknown) {
  const o = obj(p);
  const limit = o.limit === undefined ? 20 : Number(o.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ToolError("limit must be 1-100");
  return { channel: normalizeChannel(reqStr(o, "channel")), threadTs: optTs(o, "thread_ts"), limit };
}

export function parsePost(p: unknown) {
  const o = obj(p);
  const text = reqStr(o, "text");
  if (text.length > 3900) throw new ToolError("text is too long (max 3900 characters)");
  return { channel: normalizeChannel(reqStr(o, "channel")), text, threadTs: optTs(o, "thread_ts") };
}

export function parseReact(p: unknown) {
  const o = obj(p);
  const emoji = reqStr(o, "emoji").replace(/^:|:$/g, "");
  if (!/^[a-z0-9_+'-]{1,100}$/.test(emoji)) throw new ToolError("emoji must be a Slack emoji name like white_check_mark");
  const ts = optTs(o, "ts");
  if (!ts) throw new ToolError("ts is required");
  return { channel: normalizeChannel(reqStr(o, "channel")), ts, emoji };
}

/** Resolves a requested channel against the allowlist; throws when it isn't allowed. */
export function resolveAllowed(requested: string, allow: string[], known: Channel[]): Channel {
  if (!allow.length) throw new ToolError("The host owner has not given agents any Slack channels (Slack settings → Channels agents may use).");
  const ch = isChannelId(requested) ? known.find((c) => c.id === requested) ?? { id: requested, name: requested }
    : known.find((c) => c.name.toLowerCase() === requested);
  if (!ch) throw new ToolError(`Channel ${requested} not found or not visible to the bot`);
  if (!allow.includes(ch.id) && !allow.includes(ch.name.toLowerCase())) throw new ToolError(`Channel #${ch.name} is not in the allowed list`);
  return ch;
}

/** Plain-text-safe for Slack mrkdwn: escapes &, <, > so agent text can't ping @channel or forge links. */
export function escapeMrkdwn(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "…";
}

export function simplifyMessages(msgs: Message[]) {
  return msgs
    .map((m) => ({ ts: m.ts, user: m.user ?? m.bot_id ?? null, text: m.text ?? "", thread_ts: m.thread_ts ?? null, replies: m.reply_count ?? 0 }))
    .sort((a, b) => Number(a.ts) - Number(b.ts));
}

export interface StatusInput {
  reason: "finished" | "error" | "permission";
  title: string;
  branch?: string | null;
  prUrl?: string | null;
  message?: string | null;
}

export function shouldNotify(reason: StatusInput["reason"], on: "all" | "problems" | "off"): boolean {
  return on === "all" || (on === "problems" && reason !== "finished");
}

export function formatStatus(s: StatusInput): string {
  const head = { finished: ":white_check_mark: Finished", error: ":x: Failed", permission: ":raised_hand: Needs permission" }[s.reason];
  const meta = [s.branch ? `\`${escapeMrkdwn(s.branch)}\`` : "", s.prUrl ? `<${s.prUrl}|PR>` : ""].filter(Boolean).join(" · ");
  let out = `${head}: *${escapeMrkdwn(truncate(s.title, 120))}*${meta ? `  ${meta}` : ""}`;
  if (s.message) out += "\n> " + escapeMrkdwn(truncate(s.message.trim(), 600)).split("\n").slice(0, 8).join("\n> ");
  return out;
}
