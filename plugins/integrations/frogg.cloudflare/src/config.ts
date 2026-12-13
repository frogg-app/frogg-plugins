// Plugin settings with defaults applied. The host stores only what the user set.
export interface CloudflareConfig {
  apiToken: string;
  accountId: string;
  tunnelMode: "quick" | "named";
  tunnelDomain: string;
  devServerPort: number;
  pagesProject: string;
  pagesOutputDir: string;
  agentDeploys: boolean;
  agentDnsWrites: boolean;
  alertZones: string[];
  alert5xxPercent: number;
  alertMinRequests: number;
  alertPollMinutes: number;
  cloudflaredPath: string;
  wranglerCommand: string[];
}

const str = (v: unknown, d = ""): string => (typeof v === "string" && v.trim() ? v.trim() : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
function num(v: unknown, d: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
}

export function splitList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** Splits a command line on spaces; double quotes group words. No shell. */
export function splitCommand(value: string): string[] {
  const out: string[] = [];
  for (const m of value.matchAll(/"([^"]*)"|(\S+)/g)) out.push(m[1] ?? m[2]!);
  return out;
}

export function parseConfig(raw: Record<string, unknown>): CloudflareConfig {
  return {
    apiToken: str(raw.apiToken),
    accountId: str(raw.accountId),
    tunnelMode: raw.tunnelMode === "named" ? "named" : "quick",
    tunnelDomain: str(raw.tunnelDomain).toLowerCase().replace(/^\.+|\.+$/g, ""),
    devServerPort: num(raw.devServerPort, 3000, 1, 65535),
    pagesProject: str(raw.pagesProject),
    pagesOutputDir: str(raw.pagesOutputDir, "dist"),
    agentDeploys: bool(raw.agentDeploys, false),
    agentDnsWrites: bool(raw.agentDnsWrites, false),
    alertZones: splitList(raw.alertZones),
    alert5xxPercent: num(raw.alert5xxPercent, 5, 0, 100),
    alertMinRequests: num(raw.alertMinRequests, 100, 0, 1e9),
    alertPollMinutes: num(raw.alertPollMinutes, 15, 0, 1440),
    cloudflaredPath: str(raw.cloudflaredPath, "cloudflared"),
    wranglerCommand: splitCommand(str(raw.wranglerCommand, "npx --yes wrangler@4")),
  };
}

export function missingConfig(c: CloudflareConfig): string[] {
  const missing: string[] = [];
  if (!c.apiToken) missing.push("API token");
  if (c.tunnelMode === "named" && !c.tunnelDomain) missing.push("Tunnel domain (named tunnels)");
  return missing;
}

/** Resolves `rel` inside `root`; throws when it escapes. */
export function resolveInside(root: string, rel: string | undefined, join: (a: string, b: string) => string): string {
  const r = (rel ?? "").replace(/\\/g, "/");
  if (r.startsWith("/") || r.split("/").includes("..")) throw new Error(`path must stay inside the workspace: ${rel}`);
  return r ? join(root, r) : root;
}
