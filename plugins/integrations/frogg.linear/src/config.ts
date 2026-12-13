// Plugin settings with defaults applied. The host stores only what the user set.
export interface LinearConfig {
  apiKey: string;
  defaultTeam: string;
  agentCreateIssues: boolean;
  agentComments: boolean;
  agentUpdateIssues: boolean;
  pollMinutes: number;
}

const str = (v: unknown, d = ""): string => (typeof v === "string" && v.trim() ? v.trim() : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
function num(v: unknown, d: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
}

export function parseConfig(raw: Record<string, unknown>): LinearConfig {
  return {
    apiKey: str(raw.apiKey),
    defaultTeam: str(raw.defaultTeam).toUpperCase(),
    agentCreateIssues: bool(raw.agentCreateIssues, false),
    agentComments: bool(raw.agentComments, true),
    agentUpdateIssues: bool(raw.agentUpdateIssues, false),
    pollMinutes: num(raw.pollMinutes, 10, 0, 1440),
  };
}

export function missingConfig(c: LinearConfig): string[] {
  return c.apiKey ? [] : ["API key"];
}
