// Thin Cloudflare API v4 client: REST + GraphQL analytics. fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class CloudflareError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface Zone { id: string; name: string; status: string; account?: { id: string; name: string } }
export interface DnsRecord { id: string; type: string; name: string; content: string; ttl: number; proxied?: boolean }
export interface DnsInput { type?: string; name?: string; content?: string; ttl?: number; proxied?: boolean }
export interface PagesDeployment {
  id: string; url: string; environment: string; created_on: string;
  latest_stage?: { name: string; status: string };
  deployment_trigger?: { metadata?: { branch?: string; commit_message?: string } };
}
export interface WorkerScript { id: string; modified_on: string }
export interface Tunnel { id: string; name: string; status?: string }

const BASE = "https://api.cloudflare.com/client/v4";

export class CloudflareApi {
  private opts: { token: () => string; fetch: FetchFn };
  constructor(opts: { token: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = this.opts.token();
    if (!token) throw new CloudflareError("No Cloudflare API token set");
    const res = await this.opts.fetch(BASE + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: { success?: boolean; result?: T; errors?: { message: string }[] } = {};
    try { json = (await res.json()) as typeof json; } catch { /* non-JSON */ }
    if (!res.ok || json.success === false) {
      const msg = json.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`;
      throw new CloudflareError(`Cloudflare ${method} ${path}: ${msg}`, res.status);
    }
    return json.result as T;
  }

  verifyToken() { return this.request<{ id: string; status: string }>("GET", "/user/tokens/verify"); }
  accounts() { return this.request<{ id: string; name: string }[]>("GET", "/accounts?per_page=50"); }
  zones() { return this.request<Zone[]>("GET", "/zones?per_page=50"); }

  async zone(nameOrId: string): Promise<Zone> {
    const zones = await this.zones();
    const key = nameOrId.toLowerCase();
    const z = zones.find((z) => z.id === nameOrId || z.name === key);
    if (z) return z;
    // tunnelDomain may be a subdomain of a zone
    const parent = zones.filter((z) => key.endsWith("." + z.name)).sort((a, b) => b.name.length - a.name.length)[0];
    if (parent) return parent;
    throw new CloudflareError(`Zone not found or not visible to the token: ${nameOrId}`);
  }

  dnsRecords(zoneId: string) { return this.request<DnsRecord[]>("GET", `/zones/${zoneId}/dns_records?per_page=500`); }
  createDns(zoneId: string, r: DnsInput) { return this.request<DnsRecord>("POST", `/zones/${zoneId}/dns_records`, r); }
  updateDns(zoneId: string, id: string, r: DnsInput) { return this.request<DnsRecord>("PATCH", `/zones/${zoneId}/dns_records/${id}`, r); }
  deleteDns(zoneId: string, id: string) { return this.request<{ id: string }>("DELETE", `/zones/${zoneId}/dns_records/${id}`); }

  pagesProjects(acct: string) { return this.request<{ name: string; subdomain: string }[]>("GET", `/accounts/${acct}/pages/projects`); }
  pagesDeployments(acct: string, project: string) {
    return this.request<PagesDeployment[]>("GET", `/accounts/${acct}/pages/projects/${encodeURIComponent(project)}/deployments?per_page=5`);
  }
  workerScripts(acct: string) { return this.request<WorkerScript[]>("GET", `/accounts/${acct}/workers/scripts`); }

  createTunnel(acct: string, name: string) {
    return this.request<Tunnel>("POST", `/accounts/${acct}/cfd_tunnel`, { name, config_src: "cloudflare" });
  }
  tunnelToken(acct: string, id: string) { return this.request<string>("GET", `/accounts/${acct}/cfd_tunnel/${id}/token`); }
  configureTunnel(acct: string, id: string, hostname: string, service: string) {
    return this.request<unknown>("PUT", `/accounts/${acct}/cfd_tunnel/${id}/configurations`, {
      config: { ingress: [{ hostname, service }, { service: "http_status:404" }] },
    });
  }
  deleteTunnel(acct: string, id: string) { return this.request<unknown>("DELETE", `/accounts/${acct}/cfd_tunnel/${id}?cascade=true`); }

  async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await this.opts.fetch(BASE + "/graphql", {
      method: "POST",
      headers: { authorization: `Bearer ${this.opts.token()}`, "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const json = (await res.json()) as { data?: T; errors?: { message: string }[] | null };
    if (!res.ok || json.errors?.length) throw new CloudflareError(`Cloudflare GraphQL: ${json.errors?.map((e) => e.message).join("; ") ?? res.status}`);
    return json.data as T;
  }
}

/** The configured account, else the first one the token can see. */
export async function resolveAccount(api: CloudflareApi, configured: string): Promise<string> {
  if (configured) return configured;
  const a = await api.accounts();
  if (!a.length) throw new CloudflareError("The token can't see any account; set Account ID");
  return a[0]!.id;
}
