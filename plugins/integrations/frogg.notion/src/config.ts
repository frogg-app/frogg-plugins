// Plugin settings with defaults applied. The host stores only what the user set.
export interface NotionConfig {
  apiToken: string;
  defaultParentId: string;
  tasksDatabaseId: string;
  agentWrites: boolean;
  agentComments: boolean;
  allowedRoots: string[];
}

const str = (v: unknown, d = ""): string => (typeof v === "string" && v.trim() ? v.trim() : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);

/**
 * Accepts a bare id (32 hex, with or without dashes) or a Notion URL and returns the dashed UUID.
 * Returns "" when nothing id-like is found.
 */
export function normalizeId(value: unknown): string {
  if (typeof value !== "string") return "";
  const v = value.trim().split(/[?#]/)[0]!;
  const m = v.match(/([0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})$/i)
    ?? v.match(/([0-9a-f]{32})(?![0-9a-f])/i);
  if (!m) return "";
  const h = m[1]!.replace(/-/g, "").toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function parseConfig(raw: Record<string, unknown>): NotionConfig {
  return {
    apiToken: str(raw.apiToken),
    defaultParentId: normalizeId(raw.defaultParentId),
    tasksDatabaseId: normalizeId(raw.tasksDatabaseId),
    agentWrites: bool(raw.agentWrites, false),
    agentComments: bool(raw.agentComments, false),
    allowedRoots: typeof raw.allowedRoots === "string"
      ? raw.allowedRoots.split(/[,\s]+/).map(normalizeId).filter(Boolean)
      : [],
  };
}

export function missingConfig(c: NotionConfig): string[] {
  return c.apiToken ? [] : ["Integration token"];
}
