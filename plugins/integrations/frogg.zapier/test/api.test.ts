import { test } from "node:test";
import assert from "node:assert/strict";
import { listZaps, postHook, type FetchFn } from "../src/api.ts";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("postHook posts JSON and returns the request id", async () => {
  let seen: { url: string; init?: RequestInit } | null = null;
  const f: FetchFn = async (url, init) => { seen = { url, init }; return json(200, { status: "success", request_id: "r1" }); };
  assert.deepEqual(await postHook(f, "https://hooks.zapier.com/hooks/catch/1/a/", { x: 1 }), { id: "r1" });
  assert.equal(seen!.init?.method, "POST");
  assert.equal(seen!.init?.body, '{"x":1}');
  assert.equal(seen!.init?.redirect, "error");
});

test("postHook errors never contain the URL", async () => {
  const f: FetchFn = async () => json(410, {});
  await assert.rejects(postHook(f, "https://hooks.zapier.com/hooks/catch/1/secret/", {}), (e: Error) => !e.message.includes("secret") && e.message.includes("410"));
});

test("postHook refuses oversized payloads without sending", async () => {
  let called = false;
  const f: FetchFn = async () => { called = true; return json(200, {}); };
  await assert.rejects(postHook(f, "u", { big: "x".repeat(70_000) }));
  assert.equal(called, false);
});

test("listZaps sends bearer token and reads data", async () => {
  let auth = "";
  const f: FetchFn = async (_u, i) => { auth = (i?.headers as Record<string, string>).authorization; return json(200, { data: [{ id: "z", title: "T", is_enabled: true }] }); };
  assert.equal((await listZaps(f, "tok"))[0]!.title, "T");
  assert.equal(auth, "Bearer tok");
  await assert.rejects(listZaps(f, ""));
  await assert.rejects(listZaps(async () => json(401, { errors: [{ detail: "bad token" }] }), "t"), /bad token/);
});
