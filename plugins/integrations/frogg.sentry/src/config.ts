// Plugin settings with defaults applied. The host stores only what the user set.
export interface SentryConfig {
  authToken: string;
  baseUrl: string;
  organization: string;
  projects: string[];
  environment: string;
  agentIssueWrites: boolean;
  alertQuery: string;
  alertPollMinutes: number;
}

const str = (v: unknown, d = ""): string => (typeof v === "string" && v.trim() ? v.trim() : d);
function num(v: unknown, d: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
}

export function splitList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** https only (http allowed for localhost self-hosted), no trailing slash, no /api suffix. */
export function normalizeBaseUrl(value: unknown): string {
  let u = str(value, "https://sentry.io").replace(/\/+$/, "").replace(/\/api(\/0)?$/, "");
  if (!/^https?:\/\//.test(u)) u = `https://${u}`;
  const url = new URL(u);
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("Sentry URL must use https");
  return url.origin + url.pathname.replace(/\/+$/, "");
}

export function parseConfig(raw: Record<string, unknown>): SentryConfig {
  let baseUrl = "https://sentry.io";
  try { baseUrl = normalizeBaseUrl(raw.baseUrl); } catch { /* keep default */ }
  return {
    authToken: str(raw.authToken),
    baseUrl,
    organization: str(raw.organization).toLowerCase(),
    projects: splitList(raw.projects),
    environment: str(raw.environment),
    agentIssueWrites: raw.agentIssueWrites === true,
    alertQuery: str(raw.alertQuery, "is:unresolved firstSeen:-24h"),
    alertPollMinutes: num(raw.alertPollMinutes, 15, 0, 1440),
  };
}

export function missingConfig(c: SentryConfig): string[] {
  const missing: string[] = [];
  if (!c.authToken) missing.push("Auth token");
  if (!c.organization) missing.push("Organization slug");
  return missing;
}
