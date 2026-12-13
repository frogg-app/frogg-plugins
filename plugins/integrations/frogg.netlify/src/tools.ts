// Argument parsing and policy for the agent tools. Pure, so it is unit-tested directly.
export class ToolError extends Error {}

type Obj = Record<string, unknown>;
const obj = (p: unknown): Obj => (p && typeof p === "object" && !Array.isArray(p) ? (p as Obj) : {});
const optStr = (v: unknown, k: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${k} must be a string`);
  return v.trim() || undefined;
};

export function parseSite(p: unknown, fallback: string): string {
  const site = optStr(obj(p).site, "site") ?? fallback;
  if (!site) throw new ToolError("Name a site, or set Default site in the Netlify settings");
  return site;
}

export function parseLimit(p: unknown): number {
  const v = obj(p).limit;
  const n = v === undefined ? 10 : Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 50) throw new ToolError("limit must be 1-50");
  return n;
}

export interface DeployArgs { site?: string; path?: string; alias?: string; title?: string; production: boolean }

export function parseDeploy(p: unknown): DeployArgs {
  const o = obj(p);
  const alias = optStr(o.alias, "alias")?.toLowerCase();
  if (alias && !/^[a-z0-9](?:[a-z0-9-]{0,35}[a-z0-9])?$/.test(alias)) throw new ToolError("alias must be lowercase letters, digits and dashes (max 37)");
  const production = o.production === true;
  if (production && alias) throw new ToolError("alias is for draft deploys only");
  const title = optStr(o.title, "title");
  return { site: optStr(o.site, "site"), path: optStr(o.path, "path"), alias, title: title?.slice(0, 200), production };
}

/** Policy: who may deploy what. Returns an error message, or null when allowed. */
export function deployPolicy(a: { production: boolean }, c: { agentDeploys: boolean; agentProductionDeploys: boolean }): string | null {
  if (!c.agentDeploys) return "The host owner has not allowed agent deploys (Netlify settings → Let agents deploy).";
  if (a.production && !c.agentProductionDeploys)
    return "Production deploys by agents are off (Netlify settings → Let agents deploy to production). Deploy a draft instead.";
  return null;
}

export function parseId(p: unknown): string {
  const id = optStr(obj(p).id, "id");
  if (!id || !/^[A-Za-z0-9-]{6,64}$/.test(id)) throw new ToolError("id must be a deploy id");
  return id;
}
