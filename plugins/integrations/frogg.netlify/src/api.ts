// Thin Netlify API v1 client. fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class NetlifyError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface Site {
  id: string; name: string; url: string; ssl_url?: string; custom_domain?: string | null; account_slug?: string; account_id?: string;
  admin_url?: string; build_settings?: { repo_url?: string; repo_branch?: string };
  published_deploy?: { id: string; state: string; published_at?: string } | null;
}
export interface Deploy {
  id: string; site_id: string; state: string; name?: string; context?: string; branch?: string | null;
  deploy_url?: string; deploy_ssl_url?: string; ssl_url?: string; url?: string; admin_url?: string;
  error_message?: string | null; title?: string | null; commit_ref?: string | null;
  created_at: string; published_at?: string | null; deploy_time?: number | null;
  required?: string[]; summary?: { status?: string; messages?: { type: string; title: string; description?: string }[] };
}
export interface EnvVar { key: string; scopes?: string[]; values?: { context: string; value?: string }[]; is_secret?: boolean }

const BASE = "https://api.netlify.com/api/v1";

export class NetlifyApi {
  private opts: { token: () => string; fetch: FetchFn };
  constructor(opts: { token: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  async request<T>(method: string, path: string, body?: unknown, raw?: Uint8Array): Promise<T> {
    const token = this.opts.token();
    if (!token) throw new NetlifyError("No Netlify access token set");
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, "user-agent": "frogg-netlify-plugin" };
    if (raw) headers["content-type"] = "application/octet-stream";
    else if (body !== undefined) headers["content-type"] = "application/json";
    const res = await this.opts.fetch(BASE + path, {
      method,
      headers,
      body: raw ? (raw as unknown as BodyInit) : body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { /* non-JSON */ }
    if (!res.ok) {
      const msg = (json as { message?: string } | undefined)?.message || text.slice(0, 200) || `HTTP ${res.status}`;
      throw new NetlifyError(`Netlify ${method} ${path.split("?")[0]}: ${msg}`, res.status);
    }
    return json as T;
  }

  user() { return this.request<{ id: string; email?: string; full_name?: string }>("GET", "/user"); }
  sites() { return this.request<Site[]>("GET", "/sites?filter=all&per_page=100"); }
  site(id: string) { return this.request<Site>("GET", `/sites/${encodeURIComponent(id)}`); }
  deploys(siteId: string, limit = 10) { return this.request<Deploy[]>("GET", `/sites/${siteId}/deploys?per_page=${limit}`); }
  deploy(id: string) { return this.request<Deploy>("GET", `/deploys/${encodeURIComponent(id)}`); }
  createDeploy(siteId: string, body: { files: Record<string, string>; draft: boolean; branch?: string; title?: string }) {
    return this.request<Deploy>("POST", `/sites/${siteId}/deploys`, body);
  }
  uploadFile(deployId: string, filePath: string, data: Uint8Array) {
    const p = filePath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
    return this.request<unknown>("PUT", `/deploys/${deployId}/files/${p}`, undefined, data);
  }
  triggerBuild(siteId: string, clearCache: boolean) {
    return this.request<{ id: string; deploy_id: string; done?: boolean }>("POST", `/sites/${siteId}/builds`, clearCache ? { clear_cache: true } : undefined);
  }
  envVars(accountId: string, siteId: string) {
    return this.request<EnvVar[]>("GET", `/accounts/${encodeURIComponent(accountId)}/env?site_id=${encodeURIComponent(siteId)}`);
  }

  /** Finds a site by id, name, Netlify subdomain or custom domain. */
  async findSite(key: string): Promise<Site> {
    const k = key.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const all = await this.sites();
    const hit = all.find((s) => s.id === key || s.name === k || `${s.name}.netlify.app` === k || s.custom_domain === k);
    if (hit) return hit;
    throw new NetlifyError(`Site not found or not visible to the token: ${key}`);
  }
}

/** Strips anything that could hold a secret from an env var listing. */
export function envKeysOnly(vars: EnvVar[]): { key: string; scopes: string[]; contexts: string[]; secret: boolean }[] {
  return vars.map((v) => ({
    key: v.key,
    scopes: v.scopes ?? [],
    contexts: [...new Set((v.values ?? []).map((x) => x.context))],
    secret: !!v.is_secret,
  }));
}

export function deployUrl(d: Deploy): string | null {
  return d.deploy_ssl_url || d.ssl_url || d.deploy_url || d.url || null;
}

export function summarizeDeploy(d: Deploy) {
  return {
    id: d.id, state: d.state, context: d.context ?? null, branch: d.branch ?? null, title: d.title ?? null,
    url: deployUrl(d), admin: d.admin_url ?? null, error: d.error_message ?? null,
    created: d.created_at, published: d.published_at ?? null, seconds: d.deploy_time ?? null,
  };
}
