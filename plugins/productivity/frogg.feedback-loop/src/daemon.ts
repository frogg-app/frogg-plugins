import type { PluginContext } from "@frogg/plugin-api";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Runs feedback-loop review pages (server, feedback worker, optional Cloudflare quick tunnel) as
// child processes, and gates them behind Frogg's auth broker. Protocol:
// frogg docs/plans/feedback-loop-plugin-auth.md. The page server does the verification
// (assets/skill/scripts/auth.mjs); this plugin owns config, the allowlist and process lifecycle.

/** Frogg's broker key, pinned once auth.frogg.app has its signing key. Empty until then. */
export const FROGG_BROKER_PUBKEY = "";
const ENROL_TTL_MS = 10 * 60e3;

export interface PageConfig {
  id: string;
  envFile: string;
  port: number;
  tunnel: boolean;
  publicUrl: string;
  appName: string;
  worker: boolean;
  enabled: boolean;
}
interface Settings {
  gating: boolean;
  allowedEmails: string[];
  brokerUrl: string;
  brokerPublicKey: string;
}
interface Proc { child: ChildProcess | null; restarts: number; timer?: NodeJS.Timeout; stopped: boolean }
interface PageRuntime {
  cfg: PageConfig;
  root: string;
  procs: Map<string, Proc>;
  publicUrl: string | null;
  error: string | null;
}

export const normEmails = (v: unknown): string[] =>
  [...new Set(String(Array.isArray(v) ? v.join(",") : v ?? "").split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];

/** KEY=VALUE env file, as the skill's vfl.env (shell quoting and $HOME only). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const m = raw.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (!m) continue;
    let v = m[2]!.trim();
    const q = v[0];
    if (q === '"' || q === "'") { const end = v.indexOf(q, 1); v = end > 0 ? v.slice(1, end) : v.slice(1) }
    else v = v.replace(/\s+#.*$/, "");
    if (q !== "'") v = v.replace(/\$\{?HOME\}?/g, os.homedir());
    out[m[1]!] = v;
  }
  return out;
}

function assetsDir(): string {
  // dist/daemon.js -> ../assets
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "assets");
}

export default async function activate(ctx: PluginContext): Promise<void> {
  const log = ctx.log;
  const pages = new Map<string, PageRuntime>();
  let settings = await readSettings();
  let lastEnrol: { url: string; exp: number }[] = [];

  async function readSettings(): Promise<Settings> {
    const all = await ctx.settings.all();
    return {
      gating: all.gating === true,
      allowedEmails: normEmails(all.allowedEmails),
      brokerUrl: String(all.brokerUrl || "https://auth.frogg.app").replace(/\/+$/, ""),
      brokerPublicKey: String(all.brokerPublicKey || FROGG_BROKER_PUBKEY).trim(),
    };
  }
  async function readPages(): Promise<PageConfig[]> {
    const v = await ctx.settings.get<PageConfig[]>("pages");
    return Array.isArray(v) ? v : [];
  }

  const authDir = (rt: PageRuntime) => path.join(rt.root, "auth");
  function writeAllowlist(rt: PageRuntime) {
    fs.mkdirSync(authDir(rt), { recursive: true, mode: 0o700 });
    const f = path.join(authDir(rt), "allowed-emails"), body = settings.allowedEmails.map((e) => e + "\n").join("");
    let cur = ""; try { cur = fs.readFileSync(f, "utf8") } catch {}
    if (cur !== body) fs.writeFileSync(f + ".tmp", body, { mode: 0o600 }), fs.renameSync(f + ".tmp", f);
  }
  function writePublicUrl(rt: PageRuntime) {
    fs.mkdirSync(authDir(rt), { recursive: true, mode: 0o700 });
    const f = path.join(authDir(rt), "public-url");
    if (rt.publicUrl) fs.writeFileSync(f, rt.publicUrl + "\n"); else fs.rmSync(f, { force: true });
  }

  // Emails the page servers appended through enrolment flow back into the setting.
  async function harvestEnrolled() {
    const add: string[] = [];
    for (const rt of pages.values()) {
      const f = path.join(authDir(rt), "enrolled"), tmp = `${f}.${process.pid}`;
      try { fs.renameSync(f, tmp) } catch { continue }
      const t = fs.readFileSync(tmp, "utf8"); fs.rmSync(tmp, { force: true });
      for (const e of normEmails(t)) if (!settings.allowedEmails.includes(e) && !add.includes(e)) add.push(e);
    }
    if (!add.length) return;
    log.info("feedback-loop: enrolled", { emails: add });
    settings.allowedEmails = [...settings.allowedEmails, ...add];
    await ctx.settings.set("allowedEmails", settings.allowedEmails.join(", "));
    ctx.ui.notify(`Feedback Loop: added ${add.join(", ")} to the allowed accounts`, "success");
    ctx.ui.refreshPanel("fl");
  }

  function run(bin: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv }): Promise<string> {
    return new Promise((resolve, reject) =>
      execFile(bin, args, { ...opts, timeout: 60e3 }, (err, out, eo) => (err ? reject(new Error(String(eo || err.message).trim().slice(-400))) : resolve(out))));
  }

  function supervise(rt: PageRuntime, name: string, make: () => ChildProcess, onLine?: (l: string) => void) {
    const p: Proc = { child: null, restarts: 0, stopped: false };
    rt.procs.set(name, p);
    const start = () => {
      if (p.stopped) return;
      const c = make(); p.child = c; const t0 = Date.now();
      const feed = (b: Buffer) => { for (const l of b.toString().split("\n")) if (l.trim()) { onLine?.(l); log.debug(`${rt.cfg.id}/${name}: ${l}`) } };
      c.stdout?.on("data", feed); c.stderr?.on("data", feed);
      c.on("exit", (code) => {
        p.child = null; if (p.stopped) return;
        if (Date.now() - t0 > 60e3) p.restarts = 0;
        const wait = Math.min(30e3, 1000 * 2 ** p.restarts++);
        log.warn(`feedback-loop: ${rt.cfg.id}/${name} exited (${code}); restart in ${wait}ms`);
        p.timer = setTimeout(start, wait);
      });
      c.on("error", (e) => { rt.error = `${name}: ${e.message}`; log.error(rt.error) });
    };
    start();
  }

  function stopPage(rt: PageRuntime) {
    for (const p of rt.procs.values()) { p.stopped = true; if (p.timer) clearTimeout(p.timer); p.child?.kill("SIGTERM") }
    rt.procs.clear();
  }

  async function startPage(cfg: PageConfig): Promise<PageRuntime> {
    const env0 = parseEnvFile(fs.readFileSync(cfg.envFile, "utf8"));
    const root = env0.VFL_ROOT;
    if (!root) throw new Error(`${cfg.envFile}: VFL_ROOT is not set`);
    const rt: PageRuntime = { cfg, root, procs: new Map(), publicUrl: cfg.tunnel ? null : cfg.publicUrl || null, error: null };
    // Refresh the tools from the vendored skill; install.sh never overwrites items/feedback.
    const merged = path.join(os.tmpdir(), `fl-${cfg.id}-${process.pid}.env`);
    const over = [`VFL_PORT=${cfg.port}`, ...(cfg.appName ? [`VFL_APP_NAME=${JSON.stringify(cfg.appName)}`] : [])];
    fs.writeFileSync(merged, fs.readFileSync(cfg.envFile, "utf8") + "\n" + over.join("\n") + "\n", { mode: 0o600 });
    try { await run("bash", [path.join(assetsDir(), "skill/scripts/install.sh"), merged, "--page"], {}) } finally { fs.rmSync(merged, { force: true }) }
    writeAllowlist(rt); writePublicUrl(rt);
    const base: NodeJS.ProcessEnv = { ...process.env, PATH: `${os.homedir()}/.local/bin:${process.env.PATH ?? "/usr/bin:/bin"}`, HOME: os.homedir() };
    const serverEnv: NodeJS.ProcessEnv = {
      ...base, PORT: String(cfg.port), SITE_ROOT: path.join(root, "site"),
      ...(cfg.appName ? { APP_NAME: cfg.appName } : {}),
      ...(env0.VFL_FEEDBACK_OPEN ? { VFL_FEEDBACK_OPEN: env0.VFL_FEEDBACK_OPEN } : {}),
      ...(settings.gating ? { VFL_AUTH: "1", VFL_AUTH_DIR: authDir(rt), VFL_AUTH_BROKER: settings.brokerUrl, VFL_AUTH_PUBKEY: settings.brokerPublicKey } : {}),
    };
    supervise(rt, "server", () => spawn("node", ["tools/server.mjs"], { cwd: root, env: serverEnv }));
    if (cfg.worker) supervise(rt, "worker", () => spawn("node", ["tools/feedback-worker.mjs"], { cwd: root, env: base }));
    if (cfg.tunnel) {
      supervise(rt, "tunnel", () => spawn("cloudflared", ["tunnel", "--url", `http://127.0.0.1:${cfg.port}`, "--protocol", "http2", "--no-autoupdate"], { cwd: root, env: base }), (l) => {
        const m = l.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m && m[0] !== rt.publicUrl) {
          rt.publicUrl = m[0]; writePublicUrl(rt);
          fs.writeFileSync(path.join(root, "tunnel-url"), m[0] + "\n");
          log.info(`feedback-loop: ${cfg.id} published at ${m[0]}`); ctx.ui.refreshPanel("fl");
        }
      });
    }
    return rt;
  }

  async function restartAll() {
    for (const rt of pages.values()) stopPage(rt);
    pages.clear();
    for (const cfg of await readPages()) {
      if (!cfg.enabled) continue;
      try { pages.set(cfg.id, await startPage(cfg)) }
      catch (e) {
        log.error(`feedback-loop: ${cfg.id} failed to start`, { error: String(e) });
        pages.set(cfg.id, { cfg, root: "", procs: new Map(), publicUrl: null, error: (e as Error).message });
      }
    }
    ctx.ui.refreshPanel("fl");
  }

  function mintEnrol(): { id: string; url: string }[] {
    const out: { id: string; url: string }[] = [];
    for (const rt of pages.values()) {
      if (!rt.root || !rt.procs.size) continue;
      const token = crypto.randomBytes(24).toString("base64url"), exp = Date.now() + ENROL_TTL_MS;
      fs.writeFileSync(path.join(authDir(rt), "enrol.json"), JSON.stringify({ token, exp }), { mode: 0o600 });
      const origin = rt.publicUrl || `http://localhost:${rt.cfg.port}`;
      out.push({ id: rt.cfg.id, url: `${origin}/auth/login?enrol=${token}` });
    }
    lastEnrol = out.map((o) => ({ url: o.url, exp: Date.now() + ENROL_TTL_MS }));
    return out;
  }

  function renderPanel(): string {
    const L: string[] = [];
    L.push(`**Sign-in gating:** ${settings.gating ? "on" : "off"}${settings.gating && !settings.brokerPublicKey ? " — **broker key not set**: sign-in is unavailable until auth.frogg.app is live or a key is set in Settings" : ""}`);
    L.push(`**Allowed accounts:** ${settings.allowedEmails.length ? settings.allowedEmails.join(", ") : "none yet"}`, "");
    if (!pages.size) L.push("No pages. Use **Feedback Loop: publish a page**.");
    for (const rt of pages.values()) {
      const st = [...rt.procs].map(([n, p]) => `${n} ${p.child ? "up" : "down"}`).join(", ") || "stopped";
      L.push(`### ${rt.cfg.appName || rt.cfg.id}`, `- Status: ${rt.error ? `error: ${rt.error}` : st}`, `- Local: http://localhost:${rt.cfg.port}/`);
      if (rt.publicUrl) L.push(`- Public: [${rt.publicUrl}](${rt.publicUrl}/)`);
      else if (rt.cfg.tunnel) L.push("- Public: waiting for the tunnel");
      L.push("");
    }
    if (settings.gating && pages.size) {
      const links = lastEnrol.filter((e) => e.exp > Date.now());
      L.push("### Sign in to add me");
      if (links.length) L.push(...links.map((l) => `- [Sign in to add me](${l.url})`), "", "One use, for the next 10 minutes.");
      else L.push("Run **Feedback Loop: sign in to add me** for a one-time link.");
    }
    return L.join("\n");
  }

  const publishFields = [
    { key: "id", title: "Page id", type: "string", required: true, description: "Short name, e.g. review. Same id updates that page." },
    { key: "envFile", title: "Page config (vfl.env)", type: "string", required: true, description: "The skill's env file: VFL_ROOT, VFL_CWD, VFL_BRANCH, account and Discord settings." },
    { key: "port", title: "Port", type: "number", default: 8794 },
    { key: "appName", title: "App name", type: "string", description: "Header and login screen. Empty uses VFL_APP_NAME." },
    { key: "tunnel", title: "Publish with a Cloudflare quick tunnel", type: "boolean", default: true },
    { key: "publicUrl", title: "Public URL (own tunnel)", type: "string", description: "When the page is already published elsewhere; sign-in binds to this origin." },
    { key: "worker", title: "Run the feedback worker (agent per thread)", type: "boolean", default: true },
    { key: "enabled", title: "Enabled", type: "boolean", default: true },
    { key: "remove", title: "Remove this page", type: "boolean", default: false },
  ] as const;

  ctx.rpc.handle("panel.fl.render", async () => ({ kind: "markdown", markdown: renderPanel() }));
  ctx.rpc.handle("panel.fl-publish.render", async () => ({ kind: "form", fields: publishFields, submitLabel: "Save and restart" }));
  ctx.rpc.handle("panel.fl-publish.submit", async (params) => {
    const v = ((params as { values?: Record<string, unknown> })?.values ?? {}) as Record<string, unknown>;
    const id = String(v.id ?? "").trim();
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) throw new Error("Page id: lowercase letters, digits and dashes.");
    const list = (await readPages()).filter((p) => p.id !== id);
    if (v.remove !== true) {
      const envFile = path.resolve(String(v.envFile ?? "").replace(/^~(?=\/)/, os.homedir()));
      if (!fs.existsSync(envFile)) throw new Error(`No such file: ${envFile}`);
      const port = Number(v.port ?? 8794);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Port: 1024-65535.");
      if (list.some((p) => p.port === port)) throw new Error(`Port ${port} is used by another page.`);
      const publicUrl = String(v.publicUrl ?? "").trim();
      if (publicUrl && !/^https?:\/\/[^/\s]+\/?$/.test(publicUrl)) throw new Error("Public URL: an origin like https://review.example.com");
      list.push({ id, envFile, port, tunnel: v.tunnel !== false, publicUrl: publicUrl.replace(/\/$/, ""), appName: String(v.appName ?? "").trim(), worker: v.worker !== false, enabled: v.enabled !== false });
    }
    await ctx.settings.set("pages", list);
    await restartAll();
    return { ok: true };
  });
  ctx.rpc.handle("fl.restart", async () => { await restartAll(); return { pages: pages.size } });
  ctx.rpc.handle("fl.stop", async () => { for (const rt of pages.values()) stopPage(rt); ctx.ui.refreshPanel("fl"); return { ok: true } });
  ctx.rpc.handle("fl.enrol", async () => {
    if (!settings.gating) throw new Error("Turn on \"Require sign-in\" in this plugin's settings first.");
    const links = mintEnrol();
    if (!links.length) throw new Error("No running page to sign in to.");
    ctx.ui.refreshPanel("fl");
    ctx.ui.notify("Feedback Loop: sign-in link is in the Feedback Loop panel", "info");
    return { links };
  });

  ctx.settings.onChange(async (key) => {
    if (key === "pages") return;
    const prev = settings; settings = await readSettings();
    if (key === "allowedEmails") { for (const rt of pages.values()) if (rt.root) writeAllowlist(rt); ctx.ui.refreshPanel("fl"); return }
    if (prev.gating !== settings.gating || prev.brokerUrl !== settings.brokerUrl || prev.brokerPublicKey !== settings.brokerPublicKey) await restartAll();
  });

  const poll = setInterval(() => void harvestEnrolled().catch((e) => log.warn("feedback-loop: harvest failed", { error: String(e) })), 3000);
  ctx.signal.addEventListener("abort", () => { clearInterval(poll); for (const rt of pages.values()) stopPage(rt) }, { once: true });
  await restartAll();
  log.info("feedback-loop: active", { pages: pages.size, gating: settings.gating });
}

export function deactivate(): void {}
