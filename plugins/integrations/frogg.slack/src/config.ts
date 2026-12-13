// Plugin settings with defaults applied. The host stores only what the user set.
export type NotifyOn = "all" | "problems" | "off";

export interface SlackConfig {
  botToken: string;
  notifyChannel: string;
  notifyOn: NotifyOn;
  notifyWhileActive: boolean;
  includeMessage: boolean;
  agentChannels: string[];
  agentPosting: boolean;
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);

/** "#Dev, C012AB" -> ["dev", "C012AB"]: names lower-cased without '#', ids kept. */
export function normalizeChannel(v: string): string {
  const s = v.trim().replace(/^#/, "");
  return isChannelId(s) ? s : s.toLowerCase();
}

export function isChannelId(s: string): boolean {
  return /^[CGD][A-Z0-9]{6,}$/.test(s);
}

export function splitChannels(v: unknown): string[] {
  return str(v).split(/[,\s]+/).filter(Boolean).map(normalizeChannel);
}

export function parseConfig(raw: Record<string, unknown>): SlackConfig {
  const n = raw.notifyOn;
  return {
    botToken: str(raw.botToken),
    notifyChannel: str(raw.notifyChannel) ? normalizeChannel(str(raw.notifyChannel)) : "",
    notifyOn: n === "problems" || n === "off" ? n : "all",
    notifyWhileActive: bool(raw.notifyWhileActive, false),
    includeMessage: bool(raw.includeMessage, true),
    agentChannels: splitChannels(raw.agentChannels),
    agentPosting: bool(raw.agentPosting, false),
  };
}

export function missingConfig(c: SlackConfig): string[] {
  if (!c.botToken) return ["Bot token"];
  if (!c.botToken.startsWith("xoxb-")) return ["Bot token (must be a xoxb- bot token)"];
  return [];
}
