import { test } from "node:test";
import assert from "node:assert/strict";
import { SlackApi, SlackError } from "../src/api.ts";

function fake(responses: unknown[], seen: { url: string; init?: RequestInit }[] = []) {
  return async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(responses.shift()), { status: 200 });
  };
}

test("GET with query and bearer token", async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const api = new SlackApi({ token: () => "xoxb-t", fetch: fake([{ ok: true, messages: [] }], seen) });
  await api.history("C1", 5);
  assert.equal(seen[0]!.url, "https://slack.com/api/conversations.history?channel=C1&limit=5");
  assert.equal((seen[0]!.init!.headers as Record<string, string>).authorization, "Bearer xoxb-t");
});

test("POST json body, no unfurls", async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const api = new SlackApi({ token: () => "xoxb-t", fetch: fake([{ ok: true, channel: "C1", ts: "1.2" }], seen) });
  assert.equal((await api.post("C1", "hi")).ts, "1.2");
  const body = JSON.parse(String(seen[0]!.init!.body));
  assert.equal(body.unfurl_links, false);
  assert.equal(seen[0]!.init!.method, "POST");
});

test("missing_scope is explained", async () => {
  const api = new SlackApi({ token: () => "xoxb-t", fetch: fake([{ ok: false, error: "missing_scope", needed: "groups:read" }]) });
  await assert.rejects(api.authTest(), (e: unknown) => e instanceof SlackError && e.code === "missing_scope" && /groups:read/.test(e.message));
});

test("channels paginates", async () => {
  const api = new SlackApi({ token: () => "xoxb-t", fetch: fake([
    { ok: true, channels: [{ id: "C1", name: "a" }], response_metadata: { next_cursor: "n" } },
    { ok: true, channels: [{ id: "C2", name: "b" }], response_metadata: { next_cursor: "" } },
  ]) });
  assert.deepEqual((await api.channels("public_channel")).map((c) => c.id), ["C1", "C2"]);
});

test("no token", async () => {
  const api = new SlackApi({ token: () => "", fetch: fake([]) });
  await assert.rejects(api.authTest(), /No Slack bot token/);
});
