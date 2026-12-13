// Plugin settings with defaults applied. The host stores only what the user set.
export interface VercelConfig {
  token: string;
  teamId: string;
  defaultProject: string;
  agentDeploys: boolean;
  agentProductionDeploys: boolean;
  alertOnFailure: boolean;
  pollMinutes: number;
  vercelCommand: string[];
}

const str = (v: unknown, d = ""): string => (typeof v === "string" && v.trim() ? v.trim() : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
function num(v: unknown, d: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
}

/** Splits a command line on spaces; double quotes group words. No shell. */
export function splitCommand(value: string): string[] {
  const out: string[] = [];
  for (const m of value.matchAll(/"([^"]*)"|(\S+)/g)) out.push(m[1] ?? m[2]!);
  return out;
}

export function parseConfig(raw: Record<string, unknown>): VercelConfig {
  return {
    token: str(raw.token),
    teamId: str(raw.teamId),
    defaultProject: str(raw.defaultProject),
    agentDeploys: bool(raw.agentDeploys, false),
    agentProductionDeploys: bool(raw.agentProductionDeploys, false),
    alertOnFailure: bool(raw.alertOnFailure, true),
    pollMinutes: num(raw.pollMinutes, 5, 0, 1440),
    vercelCommand: splitCommand(str(raw.vercelCommand, "npx --yes vercel@latest")),
  };
}

export function missingConfig(c: VercelConfig): string[] {
  return c.token ? [] : ["Access token"];
}

/** Resolves `rel` inside `root`; throws when it escapes. */
export function resolveInside(root: string, rel: string | undefined, join: (a: string, b: string) => string): string {
  const r = (rel ?? "").replace(/\\/g, "/").replace(/^\.(\/|$)/, "");
  if (r.startsWith("/") || r.split("/").includes("..")) throw new Error(`path must stay inside the workspace: ${rel}`);
  return r ? join(root, r) : root;
}
