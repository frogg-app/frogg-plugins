// Activates dist/daemon.js against a fake host with real systemd --user units (unique prefix),
// publishes a gated page and checks login, gating, actor recording, rate limit and logout.
// Run after `npm run build`: npm test
import { test } from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error("timeout"); await sleep(200) } }

test("publish as units, log in, gate, record actor, rate limit, logout", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fl-plugin-")), root = path.join(tmp, "page");
  const port = 18000 + Math.floor(Math.random() * 1000), O = `http://127.0.0.1:${port}`, prefix = `fltest-${port}`;
  fs.writeFileSync(path.join(tmp, "vfl.env"), [`VFL_ROOT=${root}`, "VFL_CWD=/tmp", "VFL_BRANCH=main", "VFL_HOST=127.0.0.1:1", "VFL_ACCOUNT_ID=x", "VFL_CONFIG_DIR=/tmp", "VFL_DISCORD_THREAD=1", "VFL_DISCORD_REPO=/tmp", 'VFL_APP_NAME="Test App"'].join("\n"));
  const store = {}, listeners = [], handlers = new Map(), ac = new AbortController();
  const ctx = {
    log: { debug() {}, info() {}, warn: console.warn, error: console.error },
    settings: { get: async (k) => store[k], set: async (k, v) => { store[k] = v; for (const l of listeners) l(k) }, delete: async (k) => { delete store[k] }, all: async () => ({ ...store }), onChange: (l) => (listeners.push(l), { dispose() {} }) },
    rpc: { handle: (m, h) => (handlers.set(m, h), { dispose() {} }) },
    ui: { notify() {}, refreshPanel() {}, setBadge() {} }, signal: ac.signal,
  };
  await (await import(path.resolve("dist/daemon.js"))).default(ctx);
  const units = [`${prefix}.service`];
  try {
    await handlers.get("panel.fl-users.submit")({ values: { username: "Steve", password: "steve" } });
    await handlers.get("panel.fl-users.submit")({ values: { username: "paz", password: "paz" } });
    assert.deepEqual(Object.keys(store.users), ["steve", "paz"]); assert.ok(!JSON.stringify(store).includes('"steve"}'));
    await handlers.get("panel.fl-publish.submit")({ values: { id: "t", envFile: path.join(tmp, "vfl.env"), port, tunnel: false, worker: false, unitPrefix: prefix } });
    assert.match(execFileSync("systemctl", ["--user", "show", "-p", "Restart", units[0]]).toString(), /Restart=always/);
    fs.writeFileSync(path.join(root, "site/items.json"), JSON.stringify({ appName: "Test App", items: [{ id: "1", title: "x" }] }));
    const H = { "cf-connecting-ip": "1.2.3.4", "x-forwarded-proto": "https" }; // look like tunnel traffic
    const req = (p, o = {}) => fetch(O + p, { redirect: "manual", ...o, headers: { ...H, ...(o.headers || {}) } });
    const r0 = await until(() => req("/").then((r) => r.status === 302 && r));
    assert.equal(r0.headers.get("location"), "/auth/login");
    for (const p of ["/items.json", "/feedback.json", "/api/events", "/api/config", "/api/me"]) assert.equal((await req(p)).status, p.startsWith("/api") ? 401 : 302, p);
    assert.match(await (await req("/auth/login")).text(), /Frogg Feedback Loop[\s\S]*Sign in to Test App/);
    const login = (u, p, ip = "1.2.3.4") => req("/auth/login", { method: "POST", headers: { "cf-connecting-ip": ip, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ username: u, password: p }) });
    assert.equal((await login("steve", "nope")).status, 401);
    const ok = await login("steve", "steve"); assert.equal(ok.status, 303);
    const sc = ok.headers.get("set-cookie"); assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/); assert.match(sc, /Secure/);
    const C = { cookie: sc.split(";")[0] };
    assert.equal((await req("/", { headers: C })).status, 200);
    assert.equal((await (await req("/api/me", { headers: C })).json()).user, "steve");
    const fb = await req("/api/feedback", { method: "POST", headers: { ...C, "content-type": "application/json" }, body: JSON.stringify({ itemId: "1", text: "hi", author: "spoof" }) });
    assert.equal(fb.status, 200); const entry = (await fb.json()).entry; assert.equal(entry.author, "steve");
    assert.equal((await req(`/api/feedback/${entry.id}/approve`, { method: "POST", headers: C })).status, 200);
    const saved = JSON.parse(fs.readFileSync(path.join(root, "site/feedback.json"), "utf8")).feedback.find((f) => f.id === entry.id);
    assert.equal(saved.approvedBy, "steve");
    assert.equal((await req("/api/items/1/done", { method: "POST", headers: C })).status, 200);
    // rate limit: 5 failures per client
    for (let i = 0; i < 5; i++) await login("paz", "bad", "9.9.9.9");
    assert.equal((await login("paz", "paz", "9.9.9.9")).status, 429);
    assert.equal((await login("paz", "paz", "8.8.8.8")).status, 303);
    // removing a user ends their sessions; logout clears the cookie
    await handlers.get("panel.fl-users.submit")({ values: { username: "steve", remove: true } });
    await until(async () => (await req("/", { headers: C })).status === 302);
    assert.match((await req("/auth/logout")).headers.get("set-cookie"), /Max-Age=0/);
    // the unit survives the plugin and restarts after a clean SIGTERM (earlyoom)
    ac.abort();
    execFileSync("systemctl", ["--user", "kill", "-s", "TERM", units[0]]);
    await sleep(500); await until(() => req("/auth/login").then((r) => r.status === 200));
  } finally {
    try { execFileSync("systemctl", ["--user", "disable", "--now", ...units], { stdio: "ignore" }) } catch {}
    for (const u of units) fs.rmSync(path.join(os.homedir(), ".config/systemd/user", u), { force: true });
    try { execFileSync("systemctl", ["--user", "daemon-reload"]) } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
