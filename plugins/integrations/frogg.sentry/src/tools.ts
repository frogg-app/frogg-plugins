// Validates agent tool input. Throws ToolError with a message the agent can act on.
import type { IssueUpdate } from "./api.ts";

export class ToolError extends Error {}

const obj = (p: unknown): Record<string, unknown> => (p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {});
const optStr = (v: unknown, name: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${name} must be a string`);
  return v.trim();
};

const PERIODS = new Set(["1h", "24h", "7d", "14d", "30d", "90d"]);
const SORTS = new Set(["date", "new", "freq", "user"]);

export function parseIssuesList(p: unknown) {
  const o = obj(p);
  const statsPeriod = optStr(o.period, "period") ?? "14d";
  if (!PERIODS.has(statsPeriod)) throw new ToolError(`period must be one of ${[...PERIODS].join(", ")}`);
  const sort = optStr(o.sort, "sort") ?? "date";
  if (!SORTS.has(sort)) throw new ToolError(`sort must be one of ${[...SORTS].join(", ")}`);
  const limit = o.limit === undefined ? 25 : Number(o.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ToolError("limit must be 1-100");
  return {
    project: optStr(o.project, "project"),
    query: optStr(o.query, "query"),
    environment: optStr(o.environment, "environment"),
    statsPeriod,
    sort,
    limit,
  };
}

export function parseIssueId(p: unknown): string {
  const id = optStr(obj(p).issue, "issue");
  if (!id) throw new ToolError("issue is required (numeric id, short id like PROJ-1A, or issue URL)");
  const fromUrl = id.match(/\/issues\/(\d+)/);
  if (fromUrl) return fromUrl[1]!;
  if (!/^(\d+|[A-Za-z0-9_-]+-[A-Za-z0-9]+)$/.test(id)) throw new ToolError(`Not an issue id: ${id}`);
  return id;
}

export function parseIssueUpdate(p: unknown): { issue: string; update: IssueUpdate } {
  const o = obj(p);
  const issue = parseIssueId(p);
  const action = optStr(o.action, "action");
  const update: IssueUpdate = {};
  switch (action) {
    case "resolve": update.status = "resolved"; break;
    case "resolve_next_release": update.inNextRelease = true; break;
    case "unresolve": update.status = "unresolved"; break;
    case "ignore": update.status = "ignored"; break;
    case undefined: break;
    default: throw new ToolError("action must be resolve, resolve_next_release, unresolve or ignore");
  }
  if (o.assignTo !== undefined) {
    if (typeof o.assignTo !== "string") throw new ToolError("assignTo must be a string");
    update.assignedTo = o.assignTo.trim(); // "" unassigns
  }
  if (!action && update.assignedTo === undefined) throw new ToolError("Give action, assignTo, or both");
  return { issue, update };
}
