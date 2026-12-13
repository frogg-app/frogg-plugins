import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { CloudflareApi } from "../src/api.ts";
import { Tunnels, parseQuickUrl, slug, type ChildLike } from "../src/tunnels.ts";

class FakeChild extends EventEmitter implements ChildLike {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill() { this.killed = true; setImmediate(() => this.emit("exit", null)); return true; }
}

test("parseQuickUrl and slug", () => {
  assert.equal(parseQuickUrl("INF |  https://foo-bar-baz.trycloudflare.com  |"), "https://foo-bar-baz.trycloudflare.com");
  assert.equal(parseQuickUrl("nothing"), null);
  assert.equal(slug("My App/Web!"), "my-app-web");
});

test("quick tunnel resolves with URL, reuses target, closes", async () => {
  const spawned: string[][] = [];
  const children: FakeChild[] = [];
  const t = new Tunnels({
    api: {} as CloudflareApi,
    account: async () => "a",
    cloudflared: () => "cloudflared",
    spawn: (_c, args) => { spawned.push(args); const ch = new FakeChild(); children.push(ch); return ch; },
    onChange: () => {},
  });
  const p = t.open({ target: "http://localhost:3000", mode: "quick", owner: "ag1" });
  children[0]!.stderr.write("Your quick Tunnel has been created! https://abc-def.trycloudflare.com\n");
  const info = await p;
  assert.equal(info.url, "https://abc-def.trycloudflare.com");
  assert.equal(info.status, "up");
  assert.deepEqual(spawned[0], ["tunnel", "--no-autoupdate", "--url", "http://localhost:3000"]);
  assert.equal((await t.open({ target: "http://localhost:3000", mode: "quick" })).id, info.id);
  assert.equal(await t.close(info.id), true);
  assert.equal(children[0]!.killed, true);
  assert.equal(t.list().length, 0);
});

test("named tunnel provisions via API and cleans up", async () => {
  const calls: string[] = [];
  const api = {
    createTunnel: async () => (calls.push("create"), { id: "tun1", name: "x" }),
    zone: async () => ({ id: "z1", name: "example.com", status: "active" }),
    configureTunnel: async (_a: string, _id: string, host: string, svc: string) => calls.push(`config ${host} ${svc}`),
    dnsRecords: async () => [],
    createDns: async (_z: string, r: { content: string }) => (calls.push(`dns ${r.content}`), { id: "r1" }),
    tunnelToken: async () => "TOKEN",
    deleteDns: async () => calls.push("deldns"),
    deleteTunnel: async () => calls.push("deltun"),
  } as unknown as CloudflareApi;
  let child: FakeChild | null = null;
  let args: string[] = [];
  const t = new Tunnels({ api, account: async () => "acct", cloudflared: () => "cf", spawn: (_c, a) => ((args = a), (child = new FakeChild())), onChange: () => {} });
  const p = t.open({ target: "http://localhost:5173", mode: "named", domain: "dev.example.com", label: "web" });
  await new Promise((r) => setImmediate(r));
  child!.stderr.write("INF Registered tunnel connection connIndex=0\n");
  const info = await p;
  assert.equal(info.url, "https://web.dev.example.com");
  assert.deepEqual(args, ["tunnel", "--no-autoupdate", "run", "--token", "TOKEN"]);
  assert.ok(calls.includes("config web.dev.example.com http://localhost:5173"));
  assert.ok(calls.includes("dns tun1.cfargotunnel.com"));
  await t.close(info.id);
  assert.ok(calls.includes("deldns") && calls.includes("deltun"));
});

test("exit before URL rejects", async () => {
  let child: FakeChild | null = null;
  const t = new Tunnels({ api: {} as CloudflareApi, account: async () => "a", cloudflared: () => "cf", spawn: () => (child = new FakeChild()), onChange: () => {} });
  const p = t.open({ target: "http://localhost:1", mode: "quick" });
  child!.emit("exit", 1);
  await assert.rejects(p, /code 1/);
});
