import { test } from "node:test";
import assert from "node:assert/strict";
import { NOTION_VERSION, NotionApi, NotionError, richText, titleOf } from "../src/api.ts";

test("sends auth and version headers", async () => {
  let seen: { url: string; init?: RequestInit } | null = null;
  const api = new NotionApi({
    token: () => "ntn_t",
    fetch: async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ results: [], has_more: false, next_cursor: null })); },
  });
  await api.search("spec", "page", 5);
  const h = seen!.init!.headers as Record<string, string>;
  assert.equal(seen!.url, "https://api.notion.com/v1/search");
  assert.equal(h.authorization, "Bearer ntn_t");
  assert.equal(h["notion-version"], NOTION_VERSION);
  assert.deepEqual(JSON.parse(String(seen!.init!.body)).filter, { property: "object", value: "page" });
});

test("maps errors and missing token", async () => {
  const api = new NotionApi({ token: () => "t", fetch: async () => new Response(JSON.stringify({ code: "object_not_found", message: "Could not find page" }), { status: 404 }) });
  await assert.rejects(api.page("x"), (e: NotionError) => e.status === 404 && e.code === "object_not_found" && /Could not find page/.test(e.message));
  await assert.rejects(new NotionApi({ token: () => "", fetch: async () => new Response("{}") }).me(), /No Notion integration token/);
});

test("richText chunks at 2000 and titleOf", () => {
  assert.equal(richText("a".repeat(4001)).length, 3);
  assert.equal(titleOf({ object: "page", properties: { Name: { type: "title", title: [{ plain_text: "Spec" }] } } }), "Spec");
  assert.equal(titleOf({ object: "database", title: [{ plain_text: "Tasks" }] }), "Tasks");
});
