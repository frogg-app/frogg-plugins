// Plugin settings with defaults applied. The host stores only what the user set.
export interface JiraConfig {
  siteUrl: string;
  email: string;
  apiToken: string;
  cloudId: string;
  defaultProject: string;
  defaultIssueType: string;
  agentWrites: boolean;
  agentCreate: boolean;
  pollMinutes: number;
}

const str = (v: unknown, d = ""): string => (typeof v === "string" && v.trim() ? v.trim() : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
function num(v: unknown, d: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
}

/** https://acme.atlassian.net from "acme.atlassian.net/", "https://acme.atlassian.net/jira", etc. */
export function normalizeSite(v: unknown): string {
  const s = str(v);
  if (!s) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === "https:" ? u.origin : "";
  } catch {
    return "";
  }
}

export function parseConfig(raw: Record<string, unknown>): JiraConfig {
  return {
    siteUrl: normalizeSite(raw.siteUrl),
    email: str(raw.email),
    apiToken: str(raw.apiToken),
    cloudId: str(raw.cloudId),
    defaultProject: str(raw.defaultProject).toUpperCase(),
    defaultIssueType: str(raw.defaultIssueType, "Task"),
    agentWrites: bool(raw.agentWrites, false),
    agentCreate: bool(raw.agentCreate, false),
    pollMinutes: num(raw.pollMinutes, 10, 0, 1440),
  };
}

export function missingConfig(c: JiraConfig): string[] {
  const m: string[] = [];
  if (!c.siteUrl) m.push("Site URL (https)");
  if (!c.email) m.push("Atlassian account email");
  if (!c.apiToken) m.push("API token");
  return m;
}

/** REST base: the site for classic tokens, the API gateway for scoped tokens. */
export function apiBase(c: JiraConfig): string {
  return c.cloudId ? `https://api.atlassian.com/ex/jira/${encodeURIComponent(c.cloudId)}` : c.siteUrl;
}
