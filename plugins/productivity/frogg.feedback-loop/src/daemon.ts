import type { PluginContext } from "@frogg/plugin-api";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Runs feedback-loop review pages as systemd --user services (server, feedback worker, Cloudflare
// quick tunnel) so they outlive the daemon, agents and sessions. Restart=always: earlyoom's SIGTERM
// exits 0, so on-failure would leave them down. The page server enforces sign-in
// (assets/skill/scripts/auth.mjs); this plugin owns users, config and the units.
// Real sign-in (OAuth) is deferred: frogg docs/plans/feedback-loop-plugin-auth.md.

export interface PageConfig {
  id: string;
  envFile: string;
  port: number;
  tunnel: boolean;
  appName: string;
  worker: boolean;
  enabled: boolean;
  /** systemd unit name prefix; default fl-<id>. The live page keeps "review-page". */
  unitPrefix?: string;
}
type Users = Record<string, string>; // name -> scrypt hex

export const hashPassword = (password: string, salt: string, name: string): string =>
  crypto.scryptSync(password, `${salt}:${name.toLowerCase()}`, 32).toString("hex");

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

const assetsDir = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "assets");
const unitPrefix = (c: PageConfig) => c.unitPrefix || `fl-${c.id}`;
const UNIT_DIR = () => process.env.FL_UNIT_DIR || path.join(os.homedir(), ".config/systemd/user");

export default async function activate(ctx: PluginContext): Promise<void> {
  const log = ctx.log;
  // A system node outlives daemon updates; the daemon's bundled node sits in a versioned dir.
  const nodeBin = ["/usr/bin/node", "/usr/local/bin/node"].find((p) => fs.existsSync(p)) ?? process.execPath;
  const cloudflared = [path.join(os.homedir(), ".local/bin/cloudflared"), "/usr/local/bin/cloudflared", "/usr/bin/cloudflared"].find((p) => fs.existsSync(p)) ?? "cloudflared";

  // One-shot config import (migration, provisioning): <dataDir>/import.json keys go into settings.
  const imp = path.join(ctx.plugin.dataDir, "import.json");
  if (fs.existsSync(imp)) {
    try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(imp, "utf8")) as Record<string, unknown>)) await ctx.settings.set(k, v); log.info("feedback-loop: imported settings") }
    finally { fs.rmSync(imp, { force: true }) }
  }
  let salt = await ctx.settings.get<string>("salt");
  if (!salt) { salt = crypto.randomBytes(16).toString("hex"); await ctx.settings.set("salt", salt) }
  const gating = async () => (await ctx.settings.get("gating")) !== false;
  const users = async (): Promise<Users> => ((await ctx.settings.get<Users>("users")) ?? {});
  const pages = async (): Promise<PageConfig[]> => { const v = await ctx.settings.get<PageConfig[]>("pages"); return Array.isArray(v) ? v : [] };

  const run = (bin: string, args: string[]) => new Promise<string>((resolve, reject) =>
    execFile(bin, args, { timeout: 60e3 }, (err, out, eo) => (err ? reject(new Error(String(eo || err.message).trim().slice(-400))) : resolve(out))));
  const sysd = (...a: string[]) => run("systemctl", ["--user", ...a]);

  function rootOf(cfg: PageConfig): string {
    const root = parseEnvFile(fs.readFileSync(cfg.envFile, "utf8")).VFL_ROOT;
    if (!root) throw new Error(`${cfg.envFile}: VFL_ROOT is not set`);
    return root;
  }
  const writeIfChanged = (f: string, body: string, mode = 0o644): boolean => {
    let cur: string | null = null; try { cur = fs.readFileSync(f, "utf8") } catch {}
    if (cur === body) return false;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + ".tmp", body, { mode }); fs.renameSync(f + ".tmp", f); return true;
  };

  async function writeAuth(cfg: PageConfig, root: string): Promise<boolean> {
    const dir = path.join(root, "auth");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeIfChanged(path.join(dir, "users.json"), JSON.stringify({ salt, users: await users() }) + "\n", 0o600);
    const env0 = parseEnvFile(fs.readFileSync(cfg.envFile, "utf8"));
    const env = [`PORT=${cfg.port}`, `SITE_ROOT=${root}/site`, ...(cfg.appName ? [`APP_NAME=${cfg.appName}`] : []),
      ...(env0.VFL_FEEDBACK_OPEN ? [`VFL_FEEDBACK_OPEN=${env0.VFL_FEEDBACK_OPEN}`] : []),
      ...((await gating()) ? ["VFL_AUTH=1", `VFL_AUTH_DIR=${dir}`] : [])];
    return writeIfChanged(path.join(dir, "server.env"), env.join("\n") + "\n", 0o600);
  }

  function units(cfg: PageConfig, root: string): Record<string, string> {
    const p = unitPrefix(cfg), PATH = `${os.homedir()}/.local/bin:/usr/local/bin:/usr/bin:/bin`;
    const svc = (desc: string, exec: string, extra = "") => `[Unit]
Description=${desc}
StartLimitIntervalSec=0
[Service]
WorkingDirectory=${root}
Environment=PATH=${PATH}
Environment=HOME=${os.homedir()}
${extra}ExecStart=${exec}
Restart=always
RestartSec=3
[Install]
WantedBy=default.target
`;
    const out: Record<string, string> = {
      [`${p}.service`]: svc(`Frogg FL review page server (${cfg.id}, :${cfg.port})`, `${nodeBin} tools/server.mjs`, `EnvironmentFile=${root}/auth/server.env\n`),
    };
    if (cfg.worker) out[`${p}-feedback.service`] = svc(`Frogg FL feedback worker (${cfg.id})`, `${nodeBin} tools/feedback-worker.mjs`);
    if (cfg.tunnel) out[`${p}-tunnel.service`] = svc(`Frogg FL quick tunnel (${cfg.id})`,
      `/bin/sh -c '${cloudflared} tunnel --url http://127.0.0.1:${cfg.port} --protocol http2 --no-autoupdate 2>&1 | tee ${root}/tunnel.log'`,
      `ExecStartPost=/bin/sh -c 'for i in $(seq 30); do u=$(grep -oE "https://[a-z0-9-]+\\.trycloudflare\\.com" ${root}/tunnel.log | tail -1); [ -n "$u" ] && echo $u > ${root}/tunnel-url && exit 0; sleep 1; done'\n`);
    return out;
  }

  async function install(cfg: PageConfig) {
    const merged = path.join(os.tmpdir(), `fl-${cfg.id}-${process.pid}.env`);
    const over = [`VFL_PORT=${cfg.port}`, ...(cfg.appName ? [`VFL_APP_NAME=${JSON.stringify(cfg.appName)}`] : [])];
    fs.writeFileSync(merged, fs.readFileSync(cfg.envFile, "utf8") + "\n" + over.join("\n") + "\n", { mode: 0o600 });
    try { await run("bash", [path.join(assetsDir(), "skill/scripts/install.sh"), merged, "--page"]) } finally { fs.rmSync(merged, { force: true }) }
  }

  /**
   * Brings a page's units in line with its config. Only units whose file or env changed restart, so
   * a running tunnel keeps its URL. `reinstall` refreshes the tools and restarts server and worker.
   */
  async function apply(cfg: PageConfig, reinstall = false) {
    const root = rootOf(cfg);
    if (reinstall || !fs.existsSync(path.join(root, "tools/server.mjs"))) await install(cfg);
    const envChanged = await writeAuth(cfg, root);
    const want = units(cfg, root), changed: string[] = [];
    for (const [name, body] of Object.entries(want)) {
      const f = path.join(UNIT_DIR(), name);
      // An existing tunnel unit is kept as is: rewriting it would restart it and change the URL.
      if (name.endsWith("-tunnel.service") && fs.existsSync(f) && !reinstall) {
        if (!fs.readFileSync(f, "utf8").includes("Restart=always")) throw new Error(`${name} exists without Restart=always`);
        continue;
      }
      if (writeIfChanged(f, body)) changed.push(name);
    }
    await sysd("daemon-reload");
    const names = Object.keys(want);
    if (!cfg.enabled) { await sysd("disable", "--now", ...names).catch(() => {}); return }
    await sysd("enable", ...names);
    const restart = names.filter((n) => changed.includes(n) || (reinstall && !n.endsWith("-tunnel.service")) || (envChanged && n === `${unitPrefix(cfg)}.service`));
    if (restart.length) await sysd("restart", ...restart);
    await sysd("start", ...names); // no-op for running units
    log.info(`feedback-loop: ${cfg.id} applied`, { restarted: restart });
  }

  async function status(cfg: PageConfig) {
    const want = Object.keys(units(cfg, "/x"));
    const st = await Promise.all(want.map((n) => run("systemctl", ["--user", "is-active", n]).catch((e) => String(e.message || "inactive")).then((s) => `${n.replace(".service", "")} ${s.trim().split("\n")[0]}`)));
    let url = ""; try { url = fs.readFileSync(path.join(rootOf(cfg), "tunnel-url"), "utf8").trim() } catch {}
    return { st, url };
  }

  async function applyAll(reinstall = false) {
    const errs: string[] = [];
    for (const cfg of await pages()) await apply(cfg, reinstall).catch((e) => { errs.push(`${cfg.id}: ${e.message}`); log.error(`feedback-loop: ${cfg.id}`, { error: String(e) }) });
    ctx.ui.refreshPanel("fl");
    if (errs.length) throw new Error(errs.join("; "));
  }

  ctx.rpc.handle("panel.fl.render", async () => {
    const L = [`**Sign-in:** ${(await gating()) ? "required" : "off"} · **Users:** ${Object.keys(await users()).join(", ") || "none — add some in Feedback Loop: users"}`, ""];
    const list = await pages();
    if (!list.length) L.push("No pages. Use **Feedback Loop: publish a page**.");
    for (const cfg of list) {
      const s = await status(cfg).catch((e) => ({ st: [`error: ${e.message}`], url: "" }));
      L.push(`### ${cfg.appName || cfg.id}`, `- ${s.st.join(" · ")}`, `- Local: http://localhost:${cfg.port}/`);
      if (s.url) L.push(`- Public: [${s.url}](${s.url}/)`);
      L.push("");
    }
    return { kind: "markdown", markdown: L.join("\n") };
  });

  ctx.rpc.handle("panel.fl-users.render", async () => ({
    kind: "form", submitLabel: "Save user",
    fields: [
      { key: "username", title: "Username", type: "string", required: true, description: `Current: ${Object.keys(await users()).join(", ") || "none"}` },
      { key: "password", title: "Password", type: "secret", description: "Sets or replaces the password. Leave empty when removing." },
      { key: "remove", title: "Remove this user", type: "boolean", default: false },
    ],
  }));
  ctx.rpc.handle("panel.fl-users.submit", async (params) => {
    const v = ((params as { values?: Record<string, unknown> })?.values ?? {}) as Record<string, unknown>;
    const name = String(v.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9._-]{1,32}$/.test(name)) throw new Error("Username: letters, digits, dot, dash, underscore.");
    const u = { ...(await users()) };
    if (v.remove === true) delete u[name];
    else {
      const pw = String(v.password ?? "");
      if (!pw) throw new Error("Password is required.");
      u[name] = hashPassword(pw, salt!, name);
    }
    await ctx.settings.set("users", u);
    return { ok: true, users: Object.keys(u) };
  });

  ctx.rpc.handle("panel.fl-publish.render", async () => ({
    kind: "form", submitLabel: "Save and apply",
    fields: [
      { key: "id", title: "Page id", type: "string", required: true, description: "Short name, e.g. review. Same id updates that page." },
      { key: "envFile", title: "Page config (vfl.env)", type: "string", required: true, description: "The skill's env file: VFL_ROOT, VFL_CWD, VFL_BRANCH, account and Discord settings." },
      { key: "port", title: "Port", type: "number", default: 8794 },
      { key: "appName", title: "App name", type: "string", description: "Header and login screen. Empty uses VFL_APP_NAME." },
      { key: "tunnel", title: "Publish with a Cloudflare quick tunnel", type: "boolean", default: true },
      { key: "worker", title: "Run the feedback worker (agent per thread)", type: "boolean", default: true },
      { key: "unitPrefix", title: "systemd unit prefix", type: "string", description: "Default fl-<id>." },
      { key: "enabled", title: "Enabled", type: "boolean", default: true },
      { key: "remove", title: "Remove this page (stops its services)", type: "boolean", default: false },
    ],
  }));
  ctx.rpc.handle("panel.fl-publish.submit", async (params) => {
    const v = ((params as { values?: Record<string, unknown> })?.values ?? {}) as Record<string, unknown>;
    const id = String(v.id ?? "").trim();
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) throw new Error("Page id: lowercase letters, digits and dashes.");
    const all = await pages(), old = all.find((p) => p.id === id), list = all.filter((p) => p.id !== id);
    if (v.remove === true) {
      if (old) await apply({ ...old, enabled: false }).catch(() => {});
    } else {
      const envFile = path.resolve(String(v.envFile ?? "").replace(/^~(?=\/)/, os.homedir()));
      if (!fs.existsSync(envFile)) throw new Error(`No such file: ${envFile}`);
      const port = Number(v.port ?? 8794);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Port: 1024-65535.");
      if (list.some((p) => p.port === port)) throw new Error(`Port ${port} is used by another page.`);
      const prefix = String(v.unitPrefix ?? "").trim();
      if (prefix && !/^[a-z0-9-]{1,40}$/.test(prefix)) throw new Error("Unit prefix: lowercase letters, digits and dashes.");
      const cfg: PageConfig = { id, envFile, port, tunnel: v.tunnel !== false, appName: String(v.appName ?? "").trim(), worker: v.worker !== false, enabled: v.enabled !== false, ...(prefix ? { unitPrefix: prefix } : {}) };
      list.push(cfg);
      await ctx.settings.set("pages", list);
      await apply(cfg, true);
      ctx.ui.refreshPanel("fl");
      return { ok: true };
    }
    await ctx.settings.set("pages", list);
    ctx.ui.refreshPanel("fl");
    return { ok: true };
  });
  ctx.rpc.handle("fl.restart", async () => { await applyAll(true); return { ok: true } });
  ctx.rpc.handle("fl.stop", async () => {
    for (const cfg of await pages()) await sysd("stop", ...Object.keys(units(cfg, "/x"))).catch(() => {});
    ctx.ui.refreshPanel("fl"); return { ok: true };
  });

  ctx.settings.onChange((key) => {
    if (key === "users" || key === "gating") void applyAll().catch(() => {});
  });

  // Units outlive the plugin; activation only reconciles them. Deactivation leaves them running.
  await applyAll().catch((e) => log.warn("feedback-loop: apply failed", { error: String(e) }));
  log.info("feedback-loop: active", { pages: (await pages()).length });
}

export function deactivate(): void {}
