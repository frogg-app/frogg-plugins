// Thin Notion REST client. fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export const NOTION_VERSION = "2022-06-28";
const BASE = "https://api.notion.com/v1";

export class NotionError extends Error {
  readonly status?: number;
  readonly code?: string;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type Json = Record<string, any>;
export interface Paged<T> { results: T[]; next_cursor: string | null; has_more: boolean }

export class NotionApi {
  private opts: { token: () => string; fetch: FetchFn };
  constructor(opts: { token: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  async request<T = Json>(method: string, path: string, body?: unknown): Promise<T> {
    const token = this.opts.token();
    if (!token) throw new NotionError("No Notion integration token set");
    const res = await this.opts.fetch(BASE + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "notion-version": NOTION_VERSION,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: Json = {};
    try { json = (await res.json()) as Json; } catch { /* non-JSON */ }
    if (!res.ok) {
      const msg = typeof json.message === "string" ? json.message : `HTTP ${res.status}`;
      throw new NotionError(`Notion ${method} ${path.split("?")[0]}: ${msg}`, res.status, json.code);
    }
    return json as T;
  }

  me() { return this.request("GET", "/users/me"); }
  search(query: string, filter?: "page" | "database", pageSize = 20, cursor?: string) {
    return this.request<Paged<Json>>("POST", "/search", {
      query,
      page_size: pageSize,
      ...(filter ? { filter: { property: "object", value: filter } } : {}),
      ...(cursor ? { start_cursor: cursor } : {}),
      sort: { direction: "descending", timestamp: "last_edited_time" },
    });
  }
  page(id: string) { return this.request("GET", `/pages/${id}`); }
  block(id: string) { return this.request("GET", `/blocks/${id}`); }
  database(id: string) { return this.request("GET", `/databases/${id}`); }
  children(id: string, cursor?: string) {
    return this.request<Paged<Json>>("GET", `/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ""}`);
  }
  queryDatabase(id: string, body: Json) { return this.request<Paged<Json>>("POST", `/databases/${id}/query`, body); }
  createPage(body: Json) { return this.request("POST", "/pages", body); }
  updatePage(id: string, body: Json) { return this.request("PATCH", `/pages/${id}`, body); }
  append(id: string, children: Json[]) { return this.request<Paged<Json>>("PATCH", `/blocks/${id}/children`, { children }); }
  comment(pageId: string, text: string) {
    return this.request("POST", "/comments", { parent: { page_id: pageId }, rich_text: richText(text) });
  }
}

/** Notion caps a rich_text item at 2000 characters. */
export function richText(text: string): Json[] {
  const out: Json[] = [];
  for (let i = 0; i < text.length; i += 2000) out.push({ type: "text", text: { content: text.slice(i, i + 2000) } });
  return out.length ? out : [{ type: "text", text: { content: "" } }];
}

export const plain = (rt: unknown): string =>
  Array.isArray(rt) ? rt.map((r: Json) => r?.plain_text ?? r?.text?.content ?? "").join("") : "";

/** Title of a page or database object. */
export function titleOf(o: Json): string {
  if (o.object === "database") return plain(o.title) || "Untitled";
  for (const p of Object.values<Json>(o.properties ?? {})) if (p?.type === "title") return plain(p.title) || "Untitled";
  return "Untitled";
}
