// Argument parsing and result shaping for the agent tools. Pure, so it is unit-tested directly.
import { plain } from "./adf.ts";
import type { Comment, Issue, Transition } from "./api.ts";

export class ToolError extends Error {}

type Obj = Record<string, unknown>;
const obj = (p: unknown): Obj => (p && typeof p === "object" && !Array.isArray(p) ? (p as Obj) : {});
const optStr = (v: unknown, k: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${k} must be a string`);
  return v.trim() || undefined;
};
const reqStr = (v: unknown, k: string): string => {
  const s = optStr(v, k);
  if (!s) throw new ToolError(`${k} is required`);
  return s;
};
function int(v: unknown, k: string, d: number, min: number, max: number): number {
  if (v === undefined) return d;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ToolError(`${k} must be ${min}-${max}`);
  return n;
}

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
export function issueKey(v: unknown, k = "key"): string {
  const s = reqStr(v, k).toUpperCase();
  if (!KEY.test(s)) throw new ToolError(`${k} must be an issue key like ABC-123`);
  return s;
}

export function parseSearch(p: unknown) {
  const o = obj(p);
  const jql = reqStr(o.jql, "jql");
  if (jql.length > 2000) throw new ToolError("jql is too long");
  return { jql, limit: int(o.limit, "limit", 20, 1, 50) };
}

export function parseIssue(p: unknown) {
  const o = obj(p);
  return { key: issueKey(o.key), comments: int(o.comments, "comments", 10, 0, 50) };
}

export function parseComment(p: unknown) {
  const o = obj(p);
  const body = reqStr(o.body, "body");
  if (body.length > 30000) throw new ToolError("body is too long");
  return { key: issueKey(o.key), body };
}

export function parseTransition(p: unknown) {
  const o = obj(p);
  return { key: issueKey(o.key), to: reqStr(o.to, "to"), comment: optStr(o.comment, "comment") };
}

export function parseCreate(p: unknown, defaults: { project: string; type: string }) {
  const o = obj(p);
  const summary = reqStr(o.summary, "summary");
  if (summary.length > 255 || summary.includes("\n")) throw new ToolError("summary must be one line of at most 255 characters");
  const project = (optStr(o.project, "project") ?? defaults.project).toUpperCase();
  if (!project) throw new ToolError("project is required (no default project set)");
  if (!/^[A-Z][A-Z0-9_]+$/.test(project)) throw new ToolError("project must be a project key like ABC");
  let labels: string[] | undefined;
  if (o.labels !== undefined) {
    if (!Array.isArray(o.labels) || o.labels.some((l) => typeof l !== "string" || /\s/.test(l) || !l)) throw new ToolError("labels must be strings without spaces");
    labels = o.labels as string[];
  }
  return {
    summary,
    project,
    type: optStr(o.type, "type") ?? defaults.type,
    description: optStr(o.description, "description"),
    parent: o.parent === undefined ? undefined : issueKey(o.parent, "parent"),
    labels,
  };
}

export const jqlQuote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export function myIssuesJql(project: string): string {
  return `assignee = currentUser() AND resolution = Unresolved${project ? ` AND project = ${jqlQuote(project)}` : ""} ORDER BY updated DESC`;
}

export function summarize(i: Issue, site: string) {
  const f = i.fields;
  return {
    key: i.key,
    summary: f.summary,
    status: f.status?.name ?? null,
    type: f.issuetype?.name ?? null,
    priority: f.priority?.name ?? null,
    assignee: f.assignee?.displayName ?? null,
    updated: f.updated ?? null,
    url: site ? `${site}/browse/${i.key}` : null,
  };
}

export function detail(i: Issue, comments: Comment[], transitions: Transition[], site: string) {
  const f = i.fields;
  return {
    ...summarize(i, site),
    reporter: f.reporter?.displayName ?? null,
    created: f.created ?? null,
    labels: f.labels ?? [],
    parent: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary ?? null } : null,
    description: plain(f.description),
    subtasks: (f.subtasks ?? []).map((s) => ({ key: s.key, summary: s.fields.summary, status: s.fields.status?.name ?? null })),
    links: (f.issuelinks ?? []).map((l) => l.outwardIssue
      ? { relation: l.type.outward, key: l.outwardIssue.key, summary: l.outwardIssue.fields?.summary ?? null }
      : { relation: l.type.inward, key: l.inwardIssue?.key ?? null, summary: l.inwardIssue?.fields?.summary ?? null }),
    comments: comments.map((c) => ({ author: c.author?.displayName ?? null, created: c.created, body: plain(c.body) })),
    transitions: transitions.map((t) => ({ id: t.id, name: t.name, to: t.to.name })),
  };
}
