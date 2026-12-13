// Catch-hook delivery and the optional Workflow API. fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class ZapierError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export const MAX_PAYLOAD = 64 * 1024;

/** POSTs JSON to a catch hook. Zapier answers {status:"success", id, request_id}. */
export async function postHook(fetchFn: FetchFn, url: string, payload: unknown): Promise<{ id: string | null }> {
  const body = JSON.stringify(payload ?? {});
  if (Buffer.byteLength(body) > MAX_PAYLOAD) throw new ZapierError(`payload exceeds ${MAX_PAYLOAD / 1024} KB`);
  const res = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json" }, body, redirect: "error" });
  let json: { status?: string; id?: string; request_id?: string } = {};
  try { json = (await res.json()) as typeof json; } catch { /* non-JSON */ }
  // Never echo the URL: it is the credential.
  if (!res.ok || (json.status && json.status !== "success")) throw new ZapierError(`Zapier hook rejected the event: HTTP ${res.status}`, res.status);
  return { id: json.request_id ?? json.id ?? null };
}

export interface Zap { id: string; title: string; is_enabled: boolean; last_successful_run_date?: string | null; links?: { html_editor?: string } }

const API = "https://api.zapier.com/v2";

/** Workflow API, read-only: needs an OAuth access token with the `zap` scope. */
export async function listZaps(fetchFn: FetchFn, token: string): Promise<Zap[]> {
  if (!token) throw new ZapierError("No Workflow API token set (Zapier settings → Workflow API token)");
  const res = await fetchFn(`${API}/zaps?limit=100`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
  let json: { data?: Zap[]; errors?: { title?: string; detail?: string }[] } = {};
  try { json = (await res.json()) as typeof json; } catch { /* non-JSON */ }
  if (!res.ok) {
    const msg = json.errors?.map((e) => e.detail ?? e.title).join("; ") || `HTTP ${res.status}`;
    throw new ZapierError(`Zapier API: ${msg}`, res.status);
  }
  return json.data ?? [];
}
