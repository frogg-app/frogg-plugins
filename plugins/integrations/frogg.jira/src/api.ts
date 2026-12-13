// Thin Jira Cloud REST v3 client (basic auth: email + API token). fetch is injected for tests.
import { textToAdf } from "./adf.ts";

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class JiraError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface Named { name: string }
export interface User { accountId: string; displayName: string; emailAddress?: string }
export interface Transition { id: string; name: string; to: { name: string; statusCategory?: { key: string } } }
export interface IssueFields {
  summary: string;
  status?: { name: string; statusCategory?: { key: string } };
  issuetype?: Named;
  priority?: Named | null;
  assignee?: User | null;
  reporter?: User | null;
  updated?: string;
  created?: string;
  labels?: string[];
  description?: unknown;
  parent?: { key: string; fields?: { summary?: string } };
  subtasks?: { key: string; fields: { summary: string; status?: Named } }[];
  issuelinks?: { type: { outward: string; inward: string }; outwardIssue?: { key: string; fields?: { summary?: string } }; inwardIssue?: { key: string; fields?: { summary?: string } } }[];
  comment?: { total: number; comments: Comment[] };
}
export interface Issue { id: string; key: string; fields: IssueFields }
export interface Comment { id: string; author?: User; created: string; body: unknown }

export const LIST_FIELDS = ["summary", "status", "issuetype", "priority", "assignee", "updated"];

export class JiraApi {
  private opts: { base: () => string; email: () => string; token: () => string; fetch: FetchFn };
  constructor(opts: { base: () => string; email: () => string; token: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const base = this.opts.base();
    const token = this.opts.token();
    if (!base || !token) throw new JiraError("Jira site and API token are not set");
    const auth = Buffer.from(`${this.opts.email()}:${token}`).toString("base64");
    const res = await this.opts.fetch(base + path, {
      method,
      headers: {
        authorization: `Basic ${auth}`,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { /* non-JSON */ }
    if (!res.ok) {
      const j = (json ?? {}) as { errorMessages?: string[]; errors?: Record<string, string>; message?: string };
      const parts = [...(j.errorMessages ?? []), ...Object.entries(j.errors ?? {}).map(([k, v]) => `${k}: ${v}`)];
      const msg = parts.join("; ") || j.message || `HTTP ${res.status}`;
      throw new JiraError(`Jira ${method} ${path.split("?")[0]}: ${msg}`, res.status);
    }
    return json as T;
  }

  myself() { return this.request<User>("GET", "/rest/api/3/myself"); }

  async search(jql: string, limit: number, fields = LIST_FIELDS): Promise<Issue[]> {
    const r = await this.request<{ issues: Issue[] }>("POST", "/rest/api/3/search/jql", { jql, maxResults: limit, fields });
    return r.issues ?? [];
  }

  issue(key: string) {
    return this.request<Issue>("GET", `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status,issuetype,priority,assignee,reporter,created,updated,labels,description,parent,subtasks,issuelinks`);
  }

  async comments(key: string, latest: number): Promise<Comment[]> {
    if (latest <= 0) return [];
    const r = await this.request<{ comments: Comment[] }>("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/comment?orderBy=-created&maxResults=${latest}`);
    return (r.comments ?? []).reverse();
  }

  addComment(key: string, text: string) {
    return this.request<Comment>("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: textToAdf(text) });
  }

  async transitions(key: string): Promise<Transition[]> {
    const r = await this.request<{ transitions: Transition[] }>("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
    return r.transitions ?? [];
  }

  transition(key: string, id: string) {
    return this.request<void>("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id } });
  }

  createIssue(fields: Record<string, unknown>) {
    return this.request<{ id: string; key: string }>("POST", "/rest/api/3/issue", { fields });
  }
}

/** Picks a transition by id, transition name or target status name (case-insensitive). */
export function pickTransition(ts: Transition[], to: string): Transition {
  const k = to.trim().toLowerCase();
  const t = ts.find((t) => t.id === to.trim()) ?? ts.find((t) => t.name.toLowerCase() === k) ?? ts.find((t) => t.to.name.toLowerCase() === k);
  if (!t) throw new JiraError(`No transition "${to}" from the current status. Available: ${ts.map((t) => `${t.name} → ${t.to.name}`).join(", ") || "none"}`);
  return t;
}
