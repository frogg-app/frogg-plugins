// Thin Slack Web API client. fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class SlackError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export interface Channel { id: string; name: string; is_private?: boolean; is_member?: boolean; is_archived?: boolean }
export interface Message { ts: string; user?: string; bot_id?: string; text?: string; thread_ts?: string; reply_count?: number }

const BASE = "https://slack.com/api/";

/** Slack's documented hint for each missing-scope / setup error. */
export function explain(method: string, error: string, needed?: string): string {
  switch (error) {
    case "missing_scope": return `Slack ${method}: the bot token lacks scope ${needed ?? "(see README)"}; add it under OAuth & Permissions and reinstall the app`;
    case "not_in_channel": return `Slack ${method}: the bot is not in that channel; /invite it there first`;
    case "channel_not_found": return `Slack ${method}: channel not found or not visible to the bot`;
    case "invalid_auth": case "not_authed": case "token_revoked": return `Slack ${method}: the bot token is invalid or revoked`;
    default: return `Slack ${method}: ${error}`;
  }
}

export class SlackApi {
  private opts: { token: () => string; fetch: FetchFn };
  constructor(opts: { token: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  async call<T>(method: string, params: Record<string, unknown> = {}, write = false): Promise<T> {
    const token = this.opts.token();
    if (!token) throw new SlackError("No Slack bot token set", "not_authed");
    let url = BASE + method;
    const init: RequestInit = { method: write ? "POST" : "GET", headers: { authorization: `Bearer ${token}` } };
    if (write) {
      init.headers = { ...init.headers, "content-type": "application/json; charset=utf-8" };
      init.body = JSON.stringify(params);
    } else {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
      if ([...q].length) url += "?" + q;
    }
    let attempt = 0;
    for (;;) {
      const res = await this.opts.fetch(url, init);
      if (res.status === 429 && attempt++ < 2) {
        const wait = Math.min(Number(res.headers.get("retry-after") ?? "1") || 1, 30);
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      let json: { ok?: boolean; error?: string; needed?: string } & Record<string, unknown> = {};
      try { json = (await res.json()) as typeof json; } catch { /* non-JSON */ }
      if (!json.ok) {
        const code = json.error ?? `http_${res.status}`;
        throw new SlackError(explain(method, code, json.needed), code);
      }
      return json as T;
    }
  }

  authTest() { return this.call<{ team: string; user: string; user_id: string; url: string }>("auth.test"); }

  /** Public and private channels the token can list (private needs groups:read). */
  async channels(types: string): Promise<Channel[]> {
    const out: Channel[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const r = await this.call<{ channels: Channel[]; response_metadata?: { next_cursor?: string } }>(
        "conversations.list", { types, exclude_archived: true, limit: 200, cursor });
      out.push(...r.channels);
      cursor = r.response_metadata?.next_cursor || undefined;
      if (!cursor) break;
    }
    return out;
  }

  history(channel: string, limit: number) {
    return this.call<{ messages: Message[] }>("conversations.history", { channel, limit }).then((r) => r.messages);
  }
  replies(channel: string, ts: string, limit: number) {
    return this.call<{ messages: Message[] }>("conversations.replies", { channel, ts, limit }).then((r) => r.messages);
  }
  post(channel: string, text: string, thread_ts?: string) {
    return this.call<{ channel: string; ts: string }>("chat.postMessage", { channel, text, thread_ts, unfurl_links: false, unfurl_media: false }, true);
  }
  react(channel: string, timestamp: string, name: string) {
    return this.call<unknown>("reactions.add", { channel, timestamp, name }, true);
  }
}
