// Activates dist/daemon.js against a fake host, publishes a gated page and signs in with a
// locally minted broker assertion. Run after `npm run build`: node --test test/
import { test } from "node:test"; import assert from "node:assert/strict";
import crypto from "node:crypto"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error("timeout"); await sleep(150) } }

test("publish, gate, enrol, sign in, revoke", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fl-plugin-")), root = path.join(tmp, "page");
  const port = 18000 + Math.floor(Math.random() * 1000), O = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(tmp, "vfl.env"), [`VFL_ROOT=${root}`, "VFL_CWD=/tmp", "VFL_BRANCH=main", "VFL_HOST=127.0.0.1:1", "VFL_ACCOUNT_ID=x", "VFL_CONFIG_DIR=/tmp", "VFL_DISCORD_THREAD=1", "VFL_DISCORD_REPO=/tmp", 'VFL_APP_NAME="Test App"'].join("\n"));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const store = { gating: true, brokerPublicKey: publicKey.export({ format: "jwk" }).x, allowedEmails: "owner@x.com" };
  const listeners = [], handlers = new Map(), ac = new AbortController();
  const ctx = {
    log: { debug() {}, info() {}, warn: console.warn, error: console.error },
    settings: { get: async (k) => store[k], set: async (k, v) => { store[k] = v; for (const l of listeners) await l(k) }, delete: async (k) => { delete store[k] }, all: async () => ({ ...store }), onChange: (l) => (listeners.push(l), { dispose() {} }) },
    rpc: { handle: (m, h) => (handlers.set(m, h), { dispose() {} }) },
    ui: { notify() {}, refreshPanel() {}, setBadge() {} }, signal: ac.signal,
  };
  const mod = await import(path.resolve("dist/daemon.js"));
  await mod.default(ctx);
  try {
    await handlers.get("panel.fl-publish.submit")({ values: { id: "t", envFile: path.join(tmp, "vfl.env"), port, tunnel: false, publicUrl: O, worker: false } });
    assert.equal(fs.readFileSync(path.join(root, "auth/allowed-emails"), "utf8"), "owner@x.com\n");
    const H = { "cf-connecting-ip": "1.2.3.4" }; // look like tunnel traffic
    const get = (p, h = {}) => fetch(O + p, { headers: { ...H, ...h }, redirect: "manual" });
    const r0 = await until(() => get("/").then((r) => r.status === 302 && r));
    assert.equal(r0.headers.get("location"), "/auth/login");
    assert.match(await (await get("/auth/login")).text(), /Test App review/);

    const login = async (email, extra) => {
      const r = await get("/auth/start", extra ? { cookie: extra } : {}); assert.equal(r.status, 302);
      const nonce = new URL(r.headers.get("location")).searchParams.get("nonce"), nc = r.headers.get("set-cookie").split(";")[0];
      const now = Math.floor(Date.now() / 1000), p = Buffer.from(JSON.stringify({ email, provider: "github", aud: O, nonce, iat: now, exp: now + 300 })).toString("base64url");
      return get(`/auth/callback?assertion=${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString("base64url")}`, { cookie: [nc, extra].filter(Boolean).join("; ") });
    };
    assert.equal((await login("new@x.com")).status, 403);
    const { links } = await handlers.get("fl.enrol")();
    const tok = new URL(links[0].url).searchParams.get("enrol");
    const ec = (await get(`/auth/login?enrol=${tok}`)).headers.get("set-cookie").split(";")[0];
    const r1 = await login("new@x.com", ec); assert.equal(r1.status, 302);
    const sess = r1.headers.getSetCookie().find((c) => c.startsWith(`fl_s_${port}=`)).split(";")[0];
    assert.equal((await get("/", { cookie: sess })).status, 200);
    await until(async () => String(store.allowedEmails).includes("new@x.com"));
    assert.match(await handlers.get("panel.fl.render")().then((p) => p.markdown), /new@x\.com/);
    await ctx.settings.set("allowedEmails", "owner@x.com"); // revoke
    assert.equal((await get("/", { cookie: sess })).status, 302);
  } finally { ac.abort(); await sleep(200); fs.rmSync(tmp, { recursive: true, force: true }) }
});
