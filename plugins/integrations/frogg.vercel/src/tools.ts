// Argument parsing and policy for the agent tools. Pure, so it is unit-tested directly.
export class ToolError extends Error {}

type Obj = Record<string, unknown>;
const obj = (p: unknown): Obj => (p && typeof p === "object" && !Array.isArray(p) ? (p as Obj) : {});
const optStr = (v: unknown, k: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${k} must be a string`);
  return v.trim() || undefined;
};
function optInt(v: unknown, k: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ToolError(`${k} must be ${min}-${max}`);
  return n;
}

export const STATES = ["BUILDING", "ERROR", "INITIALIZING", "QUEUED", "READY", "CANCELED"];

export function parseDeploymentsArgs(p: unknown) {
  const o = obj(p);
  const state = optStr(o.state, "state")?.toUpperCase();
  if (state && !STATES.includes(state)) throw new ToolError(`state must be one of ${STATES.join(", ")}`);
  const target = optStr(o.target, "target");
  if (target && target !== "production" && target !== "preview") throw new ToolError("target must be production or preview");
  return { project: optStr(o.project, "project"), state, target, branch: optStr(o.branch, "branch"), limit: optInt(o.limit, "limit", 1, 50) ?? 20 };
}

export function parseIdArg(p: unknown): string {
  const id = optStr(obj(p).id, "id");
  if (!id) throw new ToolError("id is required");
  return id;
}

export function parseBuildLogsArgs(p: unknown) {
  const o = obj(p);
  return { id: parseIdArg(p), lines: optInt(o.lines, "lines", 1, 2000) ?? 200, errorsOnly: o.errorsOnly === true };
}

export function parseProjectArg(p: unknown): string | undefined {
  return optStr(obj(p).project, "project");
}

export function parseDeployArgs(p: unknown, policy: { agentDeploys: boolean; agentProductionDeploys: boolean }) {
  if (!policy.agentDeploys) throw new ToolError("The host owner has not allowed agent deploys (Vercel settings → Let agents deploy previews).");
  const o = obj(p);
  const production = o.production === true;
  if (production && !policy.agentProductionDeploys)
    throw new ToolError("The host owner has not allowed agent production deploys (Vercel settings → Let agents deploy to production).");
  return { path: optStr(o.path, "path"), production };
}
