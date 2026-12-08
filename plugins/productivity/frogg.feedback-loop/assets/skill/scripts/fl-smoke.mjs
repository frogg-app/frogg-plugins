// Headless smoke suite for a Feedback Loop page, used by fl-deploy.sh.
// node fl-smoke.mjs --base <url> --full --remote --user <u> --pass <p>     scratch: login, List, Board, modal, lightbox, chat send, drag, health
// node fl-smoke.mjs --base <url> --live --auth-dir <dir> --cookie-port <port>  live: health, login page, main page with a minted session
// Exit 0 = pass. Any console error or page error fails. Playwright from $FL_PLAYWRIGHT_DIR (a node_modules dir).
import { createRequire } from "node:module"; import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const A = process.argv.slice(2), arg = k => { const i = A.indexOf(k); return i < 0 ? null : A[i + 1] }, has = k => A.includes(k);
const BASE = String(arg("--base") || "").replace(/\/$/, ""), FULL = has("--full");
const req = createRequire(path.join(process.env.FL_PLAYWRIGHT_DIR || path.join(process.cwd(), "node_modules"), "x.js"));
const { chromium } = req("playwright");
const t0 = Date.now(), step = m => console.log(`smoke ${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`);
const fail = m => { console.error("SMOKE FAIL: " + m); process.exitCode = 1; throw new Error(m) };

const browser = await chromium.launch();
const errors = [];
try {
  const h = await fetch(BASE + "/api/health"); const hj = await h.json().catch(() => ({}));
  if (h.status === 404 && !has("--require-health")) step("health skipped (build has no /api/health)");
  else if (h.status !== 200 || !hj.ok) fail(`/api/health ${h.status} ${JSON.stringify(hj)}`); if (h.status === 200) step(`health ok (${hj.commit})`);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: has("--remote") ? { "cf-connecting-ip": "203.0.113.9" } : {} }); // looks remote, so the sign-in gate applies
  if (has("--live")) { // mint a session for an existing dev user instead of knowing a password
    const dir = arg("--auth-dir"), db = JSON.parse(fs.readFileSync(path.join(dir, "users.json"), "utf8")), u = Object.keys(db.users)[0];
    const key = Buffer.from(fs.readFileSync(path.join(dir, "secret"), "utf8").trim(), "hex");
    const body = Buffer.from(JSON.stringify({ u, exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
    const v = `${body}.${crypto.createHmac("sha256", key).update(body).digest("base64url")}`;
    const lp = await ctx.newPage(); const r = await lp.goto(BASE + "/auth/login");
    if (!r || r.status() !== 200 || !(await lp.locator("form[action='/auth/login']").count())) fail("login page did not load"); step("login page ok"); await lp.close();
    await ctx.addCookies([{ name: `fl_s_${arg("--cookie-port")}`, value: v, url: BASE }]);
  }
  const p = await ctx.newPage();
  p.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()) });
  p.on("pageerror", e => errors.push("pageerror: " + e.message));
  if (FULL) {
    await p.goto(BASE + "/"); if (!p.url().includes("/auth/login")) fail("not redirected to sign-in: " + p.url());
    await p.fill("#u", arg("--user")); await p.fill("#p", arg("--pass"));
    await Promise.all([p.waitForURL(u => !String(u).includes("/auth/")), p.click("button[type=submit]")]); step("login ok");
  } else await p.goto(BASE + "/");
  await p.waitForSelector("#list .item:not([hidden])", { timeout: 20000 }); step(`list ok (${await p.locator("#list .item:not([hidden])").count()} items)`);
  if (FULL) {
    await p.click(".vtabs button[data-v=board]"); await p.waitForSelector("#board:not([hidden]) .tk", { timeout: 10000 });
    step(`board ok (${await p.locator("#board .tk").count()} cards)`);
    await p.locator("#board .tk").first().click(); await p.waitForSelector(".item.modal", { timeout: 5000 }); step("modal ok");
    await p.keyboard.press("Escape"); await p.waitForSelector(".item.modal", { state: "detached", timeout: 5000 }).catch(() => {});
    // drag a card from one column into another (mouse, like a reviewer); any 2xx/409 from /move counts as wired
    const cols = p.locator("#board .bcol"); const nc = await cols.count(); let dragged = false;
    for (let i = 0; i < nc && !dragged; i++) {
      const card = cols.nth(i).locator(".tk:not(.fl-working)").first(); if (!(await card.count())) continue;
      const j = i === 0 ? 1 : 0, cb = await card.boundingBox(), tb = await cols.nth(j).boundingBox(); if (!cb || !tb) continue;
      const resp = p.waitForResponse(r => /\/api\/items\/[^/]+\/move$/.test(r.url()), { timeout: 8000 }).catch(() => null);
      await p.mouse.move(cb.x + cb.width / 2, cb.y + 10); await p.mouse.down();
      for (let k = 1; k <= 8; k++) await p.mouse.move(cb.x + cb.width / 2 + (tb.x + tb.width / 2 - cb.x - cb.width / 2) * k / 8, cb.y + 10 + (tb.y + 60 - cb.y - 10) * k / 8);
      await p.mouse.up(); const r = await resp;
      if (!r) fail("drag did not call /move"); if (![200, 409].includes(r.status())) fail(`drag /move -> ${r.status()}`);
      dragged = true; step(`drag ok (${r.status()})`);
    }
    if (!dragged) fail("no draggable card");
    await p.click(".vtabs button[data-v=list]"); await p.waitForSelector("#list .item:not([hidden])", { timeout: 5000 });
    // lightbox: List view, expand an item that has a render, then click a visible render
    const SEL = "#list .item:not([hidden]) .shot[data-id], #list .item:not([hidden]) .cmp[data-id]";
    if (!(await p.locator(SEL).count())) { await p.check("#incDone").catch(() => {}); await p.waitForTimeout(300) }
    const host = p.locator("#list .item:not([hidden])").filter({ has: p.locator(".shot[data-id], .cmp[data-id]") }).first();
    if (await host.count() && !(await host.evaluate(e => e.classList.contains("open")))) { await host.locator(".head").click(); await p.waitForTimeout(300) }
    const fig = p.locator(SEL).filter({ visible: true }).first();
    if (await fig.count()) { await fig.scrollIntoViewIfNeeded(); await fig.click({ timeout: 10000 }); await p.waitForSelector("#lb.on", { timeout: 5000 }); step("lightbox ok"); await p.keyboard.press("Escape") }
    else step("lightbox skipped (no renders)");
    // #-ref links: a .tref click opens that ticket (#167 routing)
    const rid = await p.evaluate(() => { const s = document.querySelector("#list .item[data-id]:not([hidden])"); if (!s) return null; const a = document.createElement("a"); a.className = "tref"; a.id = "smokeRef"; a.href = "#/" + s.dataset.id; a.dataset.ref = s.dataset.id; a.textContent = "#" + s.dataset.id; document.body.prepend(a); return s.dataset.id });
    if (rid) { await p.click("#smokeRef"); await p.waitForFunction(id => document.body.classList.contains("bm-open") && location.hash === "#/" + encodeURIComponent(id), rid, { timeout: 5000 }); step("ref link ok (#" + rid + ")"); await p.keyboard.press("Escape"); await p.evaluate(() => document.getElementById("smokeRef")?.remove()); await p.waitForTimeout(300) }
    // chat panel: open and send (scratch only: no worker runs)
    await p.click("#leadFab"); await p.waitForSelector("#ilead:not([hidden])", { timeout: 5000 }); step("chat open ok");
    const ta = p.locator("#ilead textarea").first(); await ta.fill("fl-deploy smoke test message");
    const resp = p.waitForResponse(r => r.url().includes("/api/feedback") && r.request().method() === "POST", { timeout: 8000 }).catch(() => null);
    await ta.press("Enter"); let r = await resp;
    if (!r) { const r2 = p.waitForResponse(r => r.url().includes("/api/feedback") && r.request().method() === "POST", { timeout: 8000 }).catch(() => null);
      await p.locator("#ilead button[type=submit], #ilead .fbsend, #ilead button.send").first().click().catch(() => {}); r = await r2 }
    if (!r || r.status() !== 200) fail(`chat send -> ${r ? r.status() : "no request"}`); step("chat send ok");
  }
  await p.waitForTimeout(1500);
  const errs = errors.filter(e => !/favicon/.test(e));
  if (errs.length) fail("console errors:\n  " + errs.join("\n  "));
  step("PASS");
} catch (e) { if (!process.exitCode) { console.error("SMOKE FAIL: " + e.message); process.exitCode = 1 }
  if (errors.length) console.error("console errors seen:\n  " + errors.slice(0, 10).join("\n  ")) }
finally { await browser.close() }
