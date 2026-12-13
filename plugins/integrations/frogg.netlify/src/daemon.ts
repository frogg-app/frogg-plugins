// frogg.netlify: daemon entry. Draft/production deploys, builds, deploy status and failure alerts.
import path from "node:path";
import type { PluginContext } from "@frogg/plugin-api";
import { NetlifyApi, deployUrl, envKeysOnly, summarizeDeploy, type Deploy, type Site } from "./api.ts";
import { missingConfig, parseConfig, resolveInside, type NetlifyConfig } from "./config.ts";
import { collectFiles, deployDir, waitForDeploy } from "./deploy.ts";
import { isFailed, renderPanel, type LocalDeploy } from "./panel.ts";
import { ToolError, deployPolicy, parseDeploy, parseId, parseLimit, parseSite, type DeployArgs } from "./tools.ts";

let stop: (() => void) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: NetlifyConfig = parseConfig(await ctx.settings.all());
  const api = new NetlifyApi({ token: () => config.apiToken, fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }) });
  const refreshPanel = () => ctx.ui.refreshPanel("netlify");

  let tokenOk: boolean | null = null;
  let lastError: string | null = null;
  let lastRefreshAt: string | null = null;
  let watched: { name: string; url: string; deploys: Deploy[] }[] = [];
  const local: LocalDeploy[] = [];
  const alerts: { at: string; message: string }[] = [];
  const alerted = new Set<string>();
  let primed = false;

  ctx.settings.onChange(() => void ctx.settings.all().then((raw) => { config = parseConfig(raw); schedule(); void refresh(); }));

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(" and ")} in the Netlify plugin settings first`);
  };

  const agentCwd = async (agentId: string | undefined): Promise<string> => {
    if (!agentId) throw new ToolError("Open this from an agent session");
    const a = await ctx.agents.get(agentId);
    if (!a) throw new ToolError("Unknown agent");
    if (a.workspaceId) {
      const ws = await ctx.workspaces.get(a.workspaceId);
      if (ws?.cwd) return ws.cwd;
    }
    return a.cwd;
  };

  const site = (key: string): Promise<Site> => api.findSite(key);

  const deploy = async (cwd: string, a: DeployArgs) => {
    requireReady();
    const s = await site(a.site ?? (config.defaultSite || (() => { throw new ToolError("Name a site, or set Default site in the Netlify settings"); })()));
    const rec: LocalDeploy = { site: s.name, status: "running", url: null, draft: !a.production, at: new Date().toISOString() };
    local.unshift(rec);
    local.splice(20);
    refreshPanel();
    try {
      const dir = resolveInside(cwd, a.path ?? config.publishDir, path.join);
      const files = await collectFiles(dir);
      const r = await deployDir(api, s.id, files, { draft: !a.production, alias: a.alias, title: a.title ?? `Frogg: ${path.basename(cwd)}` });
      rec.id = r.deploy.id;
      const done = await waitForDeploy(api, r.deploy.id);
      rec.url = deployUrl(done);
      rec.status = done.state === "ready" ? "ready" : done.state === "error" ? "failed" : "running";
      if (done.error_message) rec.error = done.error_message.slice(0, 300);
      ctx.ui.notify(
        rec.status === "failed" ? `Netlify deploy of ${s.name} failed` : `Deployed ${s.name}${rec.draft ? " (draft)" : ""}${rec.url ? `: ${rec.url}` : ""}`,
        rec.status === "failed" ? "error" : "success",
      );
      return { ...summarizeDeploy(done), site: s.name, draft: rec.draft, uploaded: r.uploaded, files: r.total };
    } catch (err) {
      rec.status = "failed";
      rec.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      refreshPanel();
    }
  };

  const refresh = async (): Promise<void> => {
    if (missingConfig(config).length) return;
    try {
      const all = config.watchSites.length ? await api.sites() : [];
      const sites = all.filter((s) => config.watchSites.some((w) => w === s.id || w === s.name || w === s.custom_domain || w === `${s.name}.netlify.app`));
      watched = await Promise.all(sites.slice(0, 10).map(async (s) => ({ name: s.name, url: s.ssl_url || s.url, deploys: await api.deploys(s.id, 5) })));
      for (const w of watched)
        for (const d of w.deploys) {
          if (!isFailed(d) || alerted.has(d.id)) continue;
          alerted.add(d.id);
          if (!primed) continue; // failures from before activation are shown, not toasted
          const msg = `${w.name}: ${d.context ?? "deploy"}${d.branch ? ` ${d.branch}` : ""} failed${d.error_message ? ` — ${d.error_message.slice(0, 160)}` : ""}`;
          alerts.unshift({ at: new Date().toISOString(), message: msg });
          alerts.splice(50);
          ctx.ui.notify(`Netlify: ${msg}`, "warning");
        }
      primed = true;
      ctx.ui.setBadge("netlify", alerts.length ? String(alerts.length) : null);
      lastError = null;
      lastRefreshAt = new Date().toISOString();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      refreshPanel();
    }
  };

  let timer: NodeJS.Timeout | null = null;
  function schedule() {
    if (timer) clearInterval(timer);
    timer = null;
    if (config.pollMinutes > 0) {
      timer = setInterval(() => void refresh(), config.pollMinutes * 60_000);
      timer.unref?.();
    }
  }
  schedule();
  void refresh();

  // Commands
  ctx.rpc.handle("netlify.verify", async () => {
    requireReady();
    try {
      const u = await api.user();
      const sites = await api.sites();
      tokenOk = true;
      ctx.ui.notify(`Netlify token OK (${u.full_name || u.email || u.id}): ${sites.length} site(s)`, "success");
      return { user: u.full_name || u.email || u.id, sites: sites.map((s) => s.name) };
    } catch (err) {
      tokenOk = false;
      throw err;
    } finally {
      refreshPanel();
    }
  });
  ctx.rpc.handle("netlify.refresh", async () => { requireReady(); await refresh(); return { ok: !lastError, error: lastError }; });

  // Session action: always a draft, whatever the production setting says.
  ctx.rpc.handle("netlify.deploy-preview", async (params) => {
    const cwd = await agentCwd((params as { agentId?: string } | null)?.agentId);
    return deploy(cwd, { production: false });
  });

  // Agent tools
  const tool = (id: string, fn: (params: unknown, agentId: string | undefined) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params, rc) => fn(params, rc.agentId));

  tool("sites", async () => {
    requireReady();
    return {
      sites: (await api.sites()).map((s) => ({
        id: s.id, name: s.name, url: s.ssl_url || s.url, customDomain: s.custom_domain ?? null,
        repo: s.build_settings?.repo_url ?? null, branch: s.build_settings?.repo_branch ?? null,
        published: s.published_deploy ? { id: s.published_deploy.id, state: s.published_deploy.state, at: s.published_deploy.published_at ?? null } : null,
      })),
    };
  });
  tool("deploys", async (p) => {
    requireReady();
    const s = await site(parseSite(p, config.defaultSite));
    return { site: s.name, deploys: (await api.deploys(s.id, parseLimit(p))).map(summarizeDeploy) };
  });
  tool("deploy_status", async (p) => {
    requireReady();
    const d = await api.deploy(parseId(p));
    return { ...summarizeDeploy(d), messages: d.summary?.messages ?? [] };
  });
  tool("deploy", async (p, agentId) => {
    const a = parseDeploy(p);
    const denied = deployPolicy(a, config);
    if (denied) throw new ToolError(denied);
    return deploy(await agentCwd(agentId), a);
  });
  tool("trigger_build", async (p) => {
    const denied = deployPolicy({ production: false }, config);
    if (denied) throw new ToolError(denied);
    requireReady();
    const s = await site(parseSite(p, config.defaultSite));
    if (!s.build_settings?.repo_url) throw new ToolError(`${s.name} has no linked repository to build; use deploy instead`);
    const b = await api.triggerBuild(s.id, (p as { clearCache?: unknown } | null)?.clearCache === true);
    ctx.ui.notify(`Netlify build started for ${s.name}`, "info");
    return { site: s.name, buildId: b.id, deployId: b.deploy_id };
  });
  tool("env_list", async (p) => {
    requireReady();
    const s = await site(parseSite(p, config.defaultSite));
    if (!s.account_id) throw new ToolError("Netlify did not return the site's account");
    return { site: s.name, vars: envKeysOnly(await api.envVars(s.account_id, s.id)) };
  });

  ctx.rpc.handle("panel.netlify.render", async () => ({
    kind: "markdown",
    markdown: renderPanel({ missing: missingConfig(config), tokenOk, sites: watched, local, alerts, lastError, lastRefreshAt }),
  }));

  stop = () => { if (timer) clearInterval(timer); timer = null; };
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  ctx.log.info("netlify: activated", { missing: missingConfig(config), watch: config.watchSites.length });
}

export async function deactivate(): Promise<void> {
  stop?.();
  stop = null;
}
