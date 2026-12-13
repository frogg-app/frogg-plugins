// Thin Vercel REST API client. fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class VercelError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface Project {
  id: string; name: string; framework?: string | null; updatedAt?: number;
  targets?: { production?: { url?: string; readyState?: string } };
}
export interface Deployment {
  uid: string; name: string; url: string | null; state?: string; readyState?: string;
  target?: string | null; created: number; projectId?: string;
  meta?: { githubCommitRef?: string; githubCommitMessage?: string; githubCommitSha?: string };
  errorMessage?: string;
}
export interface DeploymentDetail {
  id: string; name: string; url: string; readyState: string; target?: string | null; createdAt: number;
  errorCode?: string; errorMessage?: string; alias?: string[]; projectId?: string;
  meta?: Record<string, string>;
}
export interface EnvVar { id: string; key: string; target?: string[] | string; type: string; gitBranch?: string; value?: string }
export interface BuildEvent { type: string; created?: number; text?: string; payload?: { text?: string } }

const BASE = "https://api.vercel.com";

export class VercelApi {
  private opts: { token: () => string; teamId: () => string; fetch: FetchFn };
  constructor(opts: { token: () => string; teamId: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  url(path: string, query: Record<string, string | number | undefined> = {}): string {
    const u = new URL(BASE + path);
    const team = this.opts.teamId();
    if (team) u.searchParams.set(team.startsWith("team_") ? "teamId" : "slug", team);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
    return u.toString();
  }

  async get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
    const token = this.opts.token();
    if (!token) throw new VercelError("No Vercel access token set");
    const res = await this.opts.fetch(this.url(path, query), { method: "GET", headers: { authorization: `Bearer ${token}` } });
    let json: unknown = null;
    try { json = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok) {
      const e = (json as { error?: { code?: string; message?: string } } | null)?.error;
      throw new VercelError(`Vercel GET ${path}: ${e?.message ?? `HTTP ${res.status}`}`, res.status);
    }
    return json as T;
  }

  user() { return this.get<{ user: { id: string; username: string; email?: string } }>("/v2/user").then((r) => r.user); }
  async projects(search?: string, limit = 50) {
    return (await this.get<{ projects: Project[] }>("/v9/projects", { search, limit })).projects;
  }
  project(idOrName: string) { return this.get<Project>(`/v9/projects/${encodeURIComponent(idOrName)}`); }
  async deployments(q: { projectId?: string; state?: string; target?: string; branch?: string; limit?: number }) {
    const r = await this.get<{ deployments: Deployment[] }>("/v6/deployments", {
      projectId: q.projectId, state: q.state, target: q.target, branch: q.branch, limit: q.limit ?? 20,
    });
    return r.deployments;
  }
  deployment(idOrUrl: string) { return this.get<DeploymentDetail>(`/v13/deployments/${encodeURIComponent(normalizeDeploymentRef(idOrUrl))}`); }
  async buildEvents(idOrUrl: string) {
    const r = await this.get<BuildEvent[] | { events?: BuildEvent[] }>(
      `/v3/deployments/${encodeURIComponent(normalizeDeploymentRef(idOrUrl))}/events`, { builds: 1, limit: -1, direction: "forward" },
    );
    return Array.isArray(r) ? r : r.events ?? [];
  }
  async envNames(projectIdOrName: string) {
    const r = await this.get<{ envs: EnvVar[] }>(`/v10/projects/${encodeURIComponent(projectIdOrName)}/env`, { decrypt: "false" });
    // Never hand values on, even encrypted ones.
    return r.envs.map(({ id, key, target, type, gitBranch }) => ({ id, key, target, type, gitBranch }));
  }
}

/** Accepts dpl_ ids, bare hosts and https URLs; returns an id or host. */
export function normalizeDeploymentRef(ref: string): string {
  const s = ref.trim();
  if (/^https?:\/\//i.test(s)) return new URL(s).host;
  return s.replace(/\/.*$/, "");
}

export function eventText(e: BuildEvent): string {
  return (e.text ?? e.payload?.text ?? "").replace(/\s+$/, "");
}

/** Last `lines` lines of build output; errorsOnly keeps stderr and lines that look like errors. */
export function formatBuildLog(events: BuildEvent[], lines: number, errorsOnly = false): string {
  const out: string[] = [];
  for (const e of events) {
    if (e.type !== "stdout" && e.type !== "stderr" && e.type !== "command") continue;
    const text = eventText(e);
    if (!text) continue;
    for (const l of text.split("\n")) {
      if (errorsOnly && e.type !== "stderr" && !/\b(error|failed|err!)\b/i.test(l)) continue;
      out.push(l);
    }
  }
  return out.slice(-lines).join("\n");
}

export function deploymentState(d: Deployment): string {
  return d.readyState ?? d.state ?? "UNKNOWN";
}
