import { test } from "node:test";
import assert from "node:assert/strict";
import { SentryApi, projectIds } from "../src/api.ts";

function fake(routes: Record<string, unknown>, calls: { key: string; body?: unknown }[] = []) {
  return new SentryApi({
    token: () => "tok",
    baseUrl: () => "https://sentry.io",
    org: () => "acme",
    fetch: async (url, init) => {
      const key = `${init?.method ?? "GET"} ${url.replace("https://sentry.io/api/0", "")}`;
      calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      assert.equal((init?.headers as Record<string, string>).authorization, "Bearer tok");
      const hit = Object.entries(routes).find(([k]) => key.startsWith(k));
      if (!hit) return new Response(JSON.stringify({ detail: "nope" }), { status: 403 });
      return new Response(JSON.stringify(hit[1]));
    },
  });
}

test("issues builds the query", async () => {
  const calls: { key: string }[] = [];
  await fake({ "GET /organizations/acme/issues/": [] }, calls).issues({ projectIds: ["1", "2"], environment: "prod", query: "level:error" });
  const u = new URL("https://x" + calls[0]!.key.slice(4));
  assert.deepEqual(u.searchParams.getAll("project"), ["1", "2"]);
  assert.equal(u.searchParams.get("environment"), "prod");
  assert.equal(u.searchParams.get("query"), "level:error");
});

test("short ids resolve through shortids", async () => {
  const api = fake({ "GET /organizations/acme/shortids/WEB-1A/": { group: { id: "42" } }, "GET /organizations/acme/issues/42/": { id: "42" } });
  assert.equal((await api.issue("web-1a")).id, "42");
  assert.equal((await api.issue("42")).id, "42");
});

test("resolve in next release body", async () => {
  const calls: { key: string; body?: unknown }[] = [];
  await fake({ "PUT /organizations/acme/issues/42/": { status: "resolved" } }, calls).updateIssue("42", { inNextRelease: true, assignedTo: "" });
  assert.deepEqual(calls[0]!.body, { status: "resolved", statusDetails: { inNextRelease: true }, assignedTo: "" });
});

test("errors carry detail and scope hint", async () => {
  await assert.rejects(fake({}).projects(), /nope.*scope/);
});

test("projectIds maps slugs", () => {
  const all = [{ id: "1", slug: "web", name: "Web" }];
  assert.deepEqual(projectIds(all, ["WEB"]), ["1"]);
  assert.throws(() => projectIds(all, ["api"]), /not found/);
});
