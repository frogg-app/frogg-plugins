import { test } from "node:test";
import assert from "node:assert/strict";
import { NetlifyApi, envKeysOnly } from "../src/api.ts";

export function fake(routes: Record<string, unknown>, calls: { key: string; body?: unknown }[] = []) {
  return new NetlifyApi({
    token: () => "tok",
    fetch: async (url, init) => {
      const key = `${init?.method ?? "GET"} ${url.replace("https://api.netlify.com/api/v1", "")}`;
      calls.push({ key, body: init?.body });
      assert.equal((init?.headers as Record<string, string>).authorization, "Bearer tok");
      const hit = Object.entries(routes).find(([k]) => key.startsWith(k));
      if (!hit) return new Response(JSON.stringify({ code: 404, message: "Not Found" }), { status: 404 });
      return new Response(JSON.stringify(hit[1]));
    },
  });
}

const sites = [{ id: "s1", name: "blog", url: "http://blog.netlify.app", custom_domain: "blog.example.com" }];

test("findSite by id, name, subdomain, custom domain, URL", async () => {
  const api = fake({ "GET /sites": sites });
  for (const k of ["s1", "blog", "blog.netlify.app", "blog.example.com", "https://blog.example.com/x"])
    assert.equal((await api.findSite(k)).id, "s1", k);
  await assert.rejects(api.findSite("nope"), /not found/);
});

test("errors surface Netlify messages and status", async () => {
  await assert.rejects(fake({}).user(), (e: Error & { status?: number }) => /Not Found/.test(e.message) && e.status === 404);
});

test("no token, no request", async () => {
  const api = new NetlifyApi({ token: () => "", fetch: async () => { throw new Error("called"); } });
  await assert.rejects(api.user(), /No Netlify access token/);
});

test("upload path segments are encoded", async () => {
  const calls: { key: string }[] = [];
  await fake({ "PUT /deploys/d1/files/": {} }, calls).uploadFile("d1", "/a b/c#.html", new Uint8Array([1]));
  assert.equal(calls[0]!.key, "PUT /deploys/d1/files/a%20b/c%23.html");
});

test("env listing never carries values", () => {
  const out = envKeysOnly([{ key: "K", scopes: ["builds"], is_secret: true, values: [{ context: "all", value: "s3cret" }, { context: "all", value: "x" }] }]);
  assert.deepEqual(out, [{ key: "K", scopes: ["builds"], contexts: ["all"], secret: true }]);
  assert.ok(!JSON.stringify(out).includes("s3cret"));
});
