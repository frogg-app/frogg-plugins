// Argument parsing for the agent tools. Pure, so it is unit-tested directly.
export class ToolError extends Error {}

type Obj = Record<string, unknown>;
const obj = (p: unknown): Obj => (p && typeof p === "object" && !Array.isArray(p) ? (p as Obj) : {});
const optStr = (v: unknown, k: string, max = 1000): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${k} must be a string`);
  const s = v.trim();
  if (s.length > max) throw new ToolError(`${k} is longer than ${max} characters`);
  return s || undefined;
};
const optPriority = (v: unknown): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 4) throw new ToolError("priority must be 0 (none) to 4 (low)");
  return v as number;
};

export const ISSUE_ID = /^([A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}|[0-9a-f-]{36})$/;

export function parseIssueId(p: unknown): string {
  const id = optStr(obj(p).id, "id", 64);
  if (!id || !ISSUE_ID.test(id)) throw new ToolError("id must be an issue identifier like ENG-123");
  return /^[0-9a-f-]{36}$/.test(id) ? id : id.toUpperCase();
}

export interface SearchArgs { query?: string; team?: string; state?: string; mine: boolean; limit: number }

export function parseSearch(p: unknown): SearchArgs {
  const o = obj(p);
  const limit = o.limit === undefined ? 20 : Number(o.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ToolError("limit must be 1-50");
  if (o.mine !== undefined && typeof o.mine !== "boolean") throw new ToolError("mine must be a boolean");
  return { query: optStr(o.query, "query", 200), team: optStr(o.team, "team", 40), state: optStr(o.state, "state", 60), mine: o.mine === true, limit };
}

/** Builds a Linear IssueFilter for the non-text part of a search. */
export function issueFilter(a: SearchArgs, viewerId?: string): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (a.team) f.team = { key: { eq: a.team.toUpperCase() } };
  if (a.state) {
    const types = ["triage", "backlog", "unstarted", "started", "completed", "canceled"];
    f.state = types.includes(a.state.toLowerCase()) ? { type: { eq: a.state.toLowerCase() } } : { name: { eqIgnoreCase: a.state } };
  } else f.state = { type: { nin: ["completed", "canceled"] } };
  if (a.mine && viewerId) f.assignee = { id: { eq: viewerId } };
  return f;
}

export function parseCreate(p: unknown) {
  const o = obj(p);
  const title = optStr(o.title, "title", 255);
  if (!title) throw new ToolError("title is required");
  if (o.assignToMe !== undefined && typeof o.assignToMe !== "boolean") throw new ToolError("assignToMe must be a boolean");
  return {
    title,
    description: optStr(o.description, "description", 50_000),
    team: optStr(o.team, "team", 40),
    priority: optPriority(o.priority),
    assignToMe: o.assignToMe === true,
  };
}

export function parseComment(p: unknown) {
  const id = parseIssueId(p);
  const body = optStr(obj(p).body, "body", 50_000);
  if (!body) throw new ToolError("body is required");
  return { id, body };
}

export function parseUpdate(p: unknown) {
  const o = obj(p);
  const id = parseIssueId(p);
  if (o.assignToMe !== undefined && typeof o.assignToMe !== "boolean") throw new ToolError("assignToMe must be a boolean");
  const u = {
    id,
    state: optStr(o.state, "state", 60),
    title: optStr(o.title, "title", 255),
    description: optStr(o.description, "description", 50_000),
    priority: optPriority(o.priority),
    assignToMe: o.assignToMe as boolean | undefined,
  };
  if (u.state === undefined && u.title === undefined && u.description === undefined && u.priority === undefined && u.assignToMe === undefined)
    throw new ToolError("Nothing to update: give state, title, description, priority or assignToMe");
  return u;
}

/** Finds issue identifiers (ENG-123) in a branch name such as `eng-123-fix-login`. */
export function issueFromBranch(branch: string, teamKeys: string[]): string | null {
  const keys = new Set(teamKeys.map((k) => k.toUpperCase()));
  for (const m of branch.matchAll(/(?:^|[/_-])([a-z][a-z0-9]{0,9})-(\d{1,7})(?=$|[/_-])/gi)) {
    const key = m[1]!.toUpperCase();
    if (!keys.size || keys.has(key)) return `${key}-${m[2]}`;
  }
  return null;
}
