// Plugin settings with defaults applied. The host stores only what the user set.
export interface NetlifyConfig {
  apiToken: string;
  defaultSite: string;
  publishDir: string;
  agentDeploys: boolean;
  agentProductionDeploys: boolean;
  watchSites: string[];
  pollMinutes: number;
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

export function parseConfig(raw: Record<string, unknown>): NetlifyConfig {
  const defaultSite = str(raw.defaultSite);
  const watch = splitList(raw.watchSites);
  return {
    apiToken: str(raw.apiToken),
    defaultSite,
    publishDir: str(raw.publishDir, "dist"),
    agentDeploys: bool(raw.agentDeploys, false),
    agentProductionDeploys: bool(raw.agentProductionDeploys, false),
    watchSites: watch.length ? watch : defaultSite ? [defaultSite.toLowerCase()] : [],
    pollMinutes: num(raw.pollMinutes, 5, 0, 1440),
  };
}

export function missingConfig(c: NetlifyConfig): string[] {
  return c.apiToken ? [] : ["Personal access token"];
}

/** Resolves `rel` inside `root`; throws when it escapes. */
export function resolveInside(root: string, rel: string | undefined, join: (a: string, b: string) => string): string {
  const r = (rel ?? "").replace(/\\/g, "/");
  if (r.startsWith("/") || r.split("/").includes("..")) throw new Error(`path must stay inside the workspace: ${rel}`);
  return r ? join(root, r) : root;
}
