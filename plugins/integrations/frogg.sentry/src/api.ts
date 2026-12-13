// Thin Sentry REST API client (/api/0). fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class SentryError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface Project { id: string; slug: string; name: string; platform?: string | null }
export interface Issue {
  id: string; shortId: string; title: string; culprit?: string; permalink: string;
  level: string; status: string; substatus?: string | null; count: string | number; userCount: number;
  firstSeen: string; lastSeen: string;
  project: { id: string; slug: string };
  assignedTo?: { type?: string; name?: string; email?: string } | null;
  metadata?: { type?: string; value?: string; filename?: string; function?: string };
}
export interface Frame {
  filename?: string | null; absPath?: string | null; module?: string | null; function?: string | null;
  lineNo?: number | null; colNo?: number | null; inApp?: boolean | null;
  context?: [number, string][];
}
export interface EventEntry { type: string; data: Record<string, unknown> }
export interface SentryEvent {
  eventID: string; id?: string; dateCreated?: string; message?: string; title?: string;
  platform?: string; release?: { version: string } | null;
  tags?: { key: string; value: string }[];
  entries?: EventEntry[];
  contexts?: Record<string, Record<string, unknown>>;
}
export interface Release { version: string; dateCreated: string; dateReleased?: string | null; newGroups?: number; projects?: { slug: string }[] }

export interface IssueQuery { query?: string; projectIds?: string[]; environment?: string; statsPeriod?: string; sort?: string; limit?: number }
export interface IssueUpdate { status?: "resolved" | "unresolved" | "ignored"; assignedTo?: string; inNextRelease?: boolean }

export class SentryApi {
  private opts: { token: () => string; baseUrl: () => string; org: () => string; fetch: FetchFn };
  constructor(opts: { token: () => string; baseUrl: () => string; org: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  private get org() {
    const o = this.opts.org();
    if (!o) throw new SentryError("No Sentry organization set");
    return encodeURIComponent(o);
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = this.opts.token();
    if (!token) throw new SentryError("No Sentry auth token set");
    const res = await this.opts.fetch(`${this.opts.baseUrl()}/api/0${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: unknown = null;
    try { json = await res.json(); } catch { /* empty or non-JSON */ }
    if (!res.ok) {
      const detail = (json as { detail?: unknown } | null)?.detail;
      const msg = typeof detail === "string" ? detail : `HTTP ${res.status}`;
      const hint = res.status === 403 ? " (the token lacks a scope this needs; see the README)" : "";
      throw new SentryError(`Sentry ${method} ${path.split("?")[0]}: ${msg}${hint}`, res.status);
    }
    return json as T;
  }

  organization() { return this.request<{ slug: string; name: string }>("GET", `/organizations/${this.org}/`); }
  projects() { return this.request<Project[]>("GET", `/organizations/${this.org}/projects/?per_page=100`); }

  issues(q: IssueQuery = {}) {
    const p = new URLSearchParams();
    p.set("query", q.query ?? "is:unresolved");
    for (const id of q.projectIds ?? []) p.append("project", id);
    if (q.environment) p.append("environment", q.environment);
    p.set("statsPeriod", q.statsPeriod ?? "14d");
    p.set("sort", q.sort ?? "date");
    p.set("limit", String(q.limit ?? 25));
    return this.request<Issue[]>("GET", `/organizations/${this.org}/issues/?${p}`);
  }

  /** Numeric id, or a short id like PROJ-12A. */
  async issue(idOrShortId: string): Promise<Issue> {
    if (/^\d+$/.test(idOrShortId)) return this.request<Issue>("GET", `/organizations/${this.org}/issues/${idOrShortId}/`);
    const r = await this.request<{ group: Issue }>("GET", `/organizations/${this.org}/shortids/${encodeURIComponent(idOrShortId.toUpperCase())}/`);
    return r.group;
  }

  latestEvent(issueId: string) {
    return this.request<SentryEvent>("GET", `/organizations/${this.org}/issues/${encodeURIComponent(issueId)}/events/latest/`);
  }

  updateIssue(issueId: string, u: IssueUpdate) {
    const body: Record<string, unknown> = {};
    if (u.inNextRelease) { body.status = "resolved"; body.statusDetails = { inNextRelease: true }; }
    else if (u.status) body.status = u.status;
    if (u.assignedTo !== undefined) body.assignedTo = u.assignedTo;
    return this.request<Partial<Issue>>("PUT", `/organizations/${this.org}/issues/${encodeURIComponent(issueId)}/`, body);
  }

  releases(projectIds: string[] = [], limit = 10) {
    const p = new URLSearchParams({ per_page: String(limit) });
    for (const id of projectIds) p.append("project", id);
    return this.request<Release[]>("GET", `/organizations/${this.org}/releases/?${p}`);
  }
}

/** Maps configured/requested project slugs to ids. Throws on unknown slugs. */
export function projectIds(all: Project[], slugs: string[]): string[] {
  return slugs.map((s) => {
    const p = all.find((p) => p.slug.toLowerCase() === s.toLowerCase() || p.id === s);
    if (!p) throw new SentryError(`Project not found or not visible to the token: ${s}`);
    return p.id;
  });
}
