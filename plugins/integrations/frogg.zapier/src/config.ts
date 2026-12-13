// Plugin settings with defaults applied. The host stores only what the user set.
export type Reason = "finished" | "error" | "permission";

export interface ZapierConfig {
  hooks: Map<string, string>;
  hookErrors: string[];
  eventHook: string;
  eventReasons: Reason[];
  includeMessage: boolean;
  agentTriggers: boolean;
  agentHooks: string[] | "*";
  apiToken: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
const REASONS: Reason[] = ["finished", "error", "permission"];

/** Only Zapier catch hooks: https://hooks.zapier.com/hooks/catch/<account>/<hook>/ */
export function isZapierHook(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "hooks.zapier.com" && !u.port && !u.username && /^\/hooks\/catch\/\d+\/\w+\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

/** Parses `name=url` entries separated by newlines or commas. */
export function parseHooks(value: unknown): { hooks: Map<string, string>; errors: string[] } {
  const hooks = new Map<string, string>();
  const errors: string[] = [];
  for (const entry of str(value).split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)) {
    const eq = entry.indexOf("=");
    const name = eq > 0 ? entry.slice(0, eq).trim().toLowerCase() : "";
    const url = eq > 0 ? entry.slice(eq + 1).trim() : "";
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(name)) errors.push(`invalid hook name in "${entry.slice(0, 20)}…"`);
    else if (!isZapierHook(url)) errors.push(`${name}: not a hooks.zapier.com catch hook URL`);
    else if (hooks.has(name)) errors.push(`${name}: defined twice`);
    else hooks.set(name, url);
  }
  return { hooks, errors };
}

export function parseConfig(raw: Record<string, unknown>): ZapierConfig {
  const { hooks, errors } = parseHooks(raw.webhooks);
  const reasonsRaw = raw.eventReasons === undefined ? "finished,error" : str(raw.eventReasons);
  const agentHooksRaw = str(raw.agentHooks).toLowerCase();
  return {
    hooks,
    hookErrors: errors,
    eventHook: str(raw.eventHook).toLowerCase(),
    eventReasons: REASONS.filter((r) => reasonsRaw.split(",").map((s) => s.trim()).includes(r)),
    includeMessage: bool(raw.includeMessage, false),
    agentTriggers: bool(raw.agentTriggers, false),
    agentHooks: agentHooksRaw === "*" ? "*" : agentHooksRaw.split(/[,\s]+/).filter(Boolean),
    apiToken: str(raw.apiToken),
  };
}

export function missingConfig(c: ZapierConfig): string[] {
  const missing: string[] = [];
  if (!c.hooks.size) missing.push("Catch hooks");
  if (c.eventHook && !c.hooks.has(c.eventHook)) missing.push(`a catch hook named "${c.eventHook}" (Event hook)`);
  return missing;
}

/** Hook names an agent may trigger under the current settings. */
export function agentAllowedHooks(c: ZapierConfig): string[] {
  if (!c.agentTriggers) return [];
  const names = [...c.hooks.keys()];
  return c.agentHooks === "*" ? names : names.filter((n) => (c.agentHooks as string[]).includes(n));
}
