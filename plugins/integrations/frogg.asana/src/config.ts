// Plugin settings with defaults applied. Keys match contributes.settings in frogg-plugin.json.
export interface AsanaConfig {
  accessToken: string;
  asanaProject: string;
  froggProject: string;
  syncComments: boolean;
  startAgents: boolean;
  allowedUsers: string[];
  provider: string;
  pollSeconds: number;
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);

/** Accepts a bare gid or any Asana project URL (classic /0/<gid>/ or /project/<gid>/). */
export function projectGid(value: string): string {
  const v = value.trim();
  if (/^\d+$/.test(v)) return v;
  const m = v.match(/\/project\/(\d+)/) ?? v.match(/app\.asana\.com\/0\/(\d+)/);
  return m?.[1] ?? "";
}

export function parseConfig(raw: Record<string, unknown>): AsanaConfig {
  const poll = Number(raw.pollSeconds ?? 60);
  return {
    accessToken: str(raw.accessToken),
    asanaProject: projectGid(str(raw.asanaProject)),
    froggProject: str(raw.froggProject),
    syncComments: bool(raw.syncComments, true),
    startAgents: bool(raw.startAgents, true),
    allowedUsers: str(raw.allowedUsers)
      .split(/[,\s]+/)
      .map((s) => s.toLowerCase())
      .filter(Boolean),
    provider: str(raw.provider) || "claude",
    pollSeconds: Number.isFinite(poll) && poll >= 15 ? poll : 60,
  };
}

export function missingConfig(c: AsanaConfig): string[] {
  const out: string[] = [];
  if (!c.accessToken) out.push("personal access token");
  if (!c.asanaProject) out.push("Asana project");
  if (!c.froggProject) out.push("Frogg project");
  return out;
}

/** The token owner may always start agents; others only when listed by email or gid. */
export function isAllowedUser(
  c: AsanaConfig,
  user: { gid?: string; email?: string } | null | undefined,
  meGid: string | null,
): boolean {
  if (!user?.gid) return false;
  if (meGid && user.gid === meGid) return true;
  return c.allowedUsers.includes(user.gid) || (!!user.email && c.allowedUsers.includes(user.email.toLowerCase()));
}
