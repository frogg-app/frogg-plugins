import { test } from "node:test";
import assert from "node:assert/strict";
import { CloudflareApi, resolveAccount } from "../src/api.ts";

function fake(routes: Record<string, unknown>, calls: string[] = []) {
  return new CloudflareApi({
    token: () => "tok",
    fetch: async (url, init) => {
      const key = `${init?.method ?? "GET"} ${url.replace("https://api.cloudflare.com/client/v4", "")}`;
      calls.push(key);
      assert.equal((init?.headers as Record<string, string>).authorization, "Bearer tok");
      const hit = Object.entries(routes).find(([k]) => key.startsWith(k));
      if (!hit) return new Response(JSON.stringify({ success: false, errors: [{ message: "nope" }] }), { status: 404 });
      return new Response(JSON.stringify({ success: true, result: hit[1] }));
    },
  });
}

test("zone lookup by name, id and parent", async () => {
  const api = fake({ "GET /zones": [{ id: "z1", name: "example.com", status: "active" }] });
  assert.equal((await api.zone("example.com")).id, "z1");
  assert.equal((await api.zone("z1")).name, "example.com");
  assert.equal((await api.zone("dev.example.com")).id, "z1");
  await assert.rejects(api.zone("other.org"));
});

test("errors surface Cloudflare messages", async () => {
  await assert.rejects(fake({}).verifyToken(), /nope/);
});

test("resolveAccount prefers setting", async () => {
  const api = fake({ "GET /accounts": [{ id: "a1", name: "A" }] });
  assert.equal(await resolveAccount(api, "cfg"), "cfg");
  assert.equal(await resolveAccount(api, ""), "a1");
});
