// frogg.cloudflare: daemon entry. Tunnels, Pages/Workers deploys, DNS, analytics and alerts.
import { spawn } from "node:child_process";
import path from "node:path";
import type { PluginContext } from "@frogg/plugin-api";
import { CloudflareApi, resolveAccount, type Zone } from "./api.ts";
import { checkAlert, workerSummary, zoneSummary, type WorkerSummary, type ZoneSummary } from "./analytics.ts";
import { missingConfig, parseConfig, resolveInside, type CloudflareConfig } from "./config.ts";
import { runWrangler, wranglerArgs, type DeployRecord } from "./deploy.ts";
import { renderPanel } from "./panel.ts";
import { serveStatic } from "./static.ts";
import { ToolError, parseDeploy, parseDnsWrite, parseTunnelOpen, parseZoneArg } from "./tools.ts";
import { Tunnels, type TunnelInfo } from "./tunnels.ts";

let stop: (() => Promise<void>) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: CloudflareConfig = parseConfig(await ctx.settings.all());
  const api = new CloudflareApi({ token: () => config.apiToken, fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }) });
  const account = () => resolveAccount(api, config.accountId);
  const refreshPanel = () => ctx.ui.refreshPanel("cloudflare");

  let tokenOk: boolean | null = null;
  let lastError: string | null = null;
  let lastRefreshAt: string | null = null;
  let zones: ZoneSummary[] = [];
  let workers: WorkerSummary[] = [];
  const deploys: DeployRecord[] = [];
  const alerts: { at: string; message: string }[] = [];
  const alerted = new Set<string>();

  const tunnels = new Tunnels({
    api,
    account,
    cloudflared: () => config.cloudflaredPath,
    spawn: (cmd, args, env) => spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] }),
    onChange: (t: TunnelInfo) => {
      ctx.ui.setBadge("cloudflare", tunnels.list().length ? String(tunnels.list().length) : null);
      if (t.status === "exited" && t.error) ctx.ui.notify(`Tunnel ${t.url ?? t.id} closed: ${t.error}`, "warning");
      refreshPanel();
    },
  });

  ctx.settings.onChange(() => void ctx.settings.all().then((raw) => { config = parseConfig(raw); schedule(); refreshPanel(); }));

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(" and ")} in the Cloudflare plugin settings first`);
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

  const openTunnel = async (o: { port?: number; dir?: string; label?: string; owner: string | null }) => {
    requireReady();
    let target: string;
    let onClose: (() => void) | undefined;
    if (o.port) target = `http://localhost:${o.port}`;
    else {
      const existing = tunnels.list().find((t) => t.label === o.dir);
      if (existing) return existing;
      const srv = await serveStatic(o.dir!);
      target = `http://127.0.0.1:${srv.port}`;
      onClose = srv.close;
    }
    try {
      return await tunnels.open({ target, mode: config.tunnelMode, domain: config.tunnelDomain, label: o.label, owner: o.owner, onClose });
    } catch (err) {
      onClose?.();
      throw err;
    }
  };

  const deploy = async (cwd: string, d: ReturnType<typeof parseDeploy>): Promise<DeployRecord> => {
    requireReady();
    const project = d.project ?? config.pagesProject;
    const rec: DeployRecord = { kind: d.kind, target: d.kind === "pages" ? project || "(no project)" : path.basename(cwd), status: "running", url: null, at: new Date().toISOString() };
    deploys.unshift(rec);
    deploys.splice(20);
    refreshPanel();
    try {
      const dir = d.kind === "pages" ? resolveInside(cwd, d.path ?? config.pagesOutputDir, path.join) : undefined;
      const args = wranglerArgs(d.kind, { dir: dir && path.relative(cwd, dir), project, branch: d.branch });
      const r = await runWrangler(
        (cmd, a, o) => spawn(cmd, a, { ...o, stdio: ["ignore", "pipe", "pipe"] }),
        config.wranglerCommand, args,
        { cwd, token: config.apiToken, accountId: config.accountId },
      );
      rec.status = r.ok ? "success" : "failed";
      rec.url = r.url;
      if (!r.ok) rec.error = r.output.trim().split("\n").slice(-3).join(" ").slice(0, 300);
      ctx.ui.notify(r.ok ? `Deployed ${rec.target}${r.url ? `: ${r.url}` : ""}` : `Deploy of ${rec.target} failed`, r.ok ? "success" : "error");
      return rec;
    } catch (err) {
      rec.status = "failed";
      rec.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      refreshPanel();
    }
  };

  const monitoredZones = async (): Promise<Zone[]> => {
    const all = await api.zones();
    return config.alertZones.length ? all.filter((z) => config.alertZones.includes(z.name)) : all;
  };

  const refresh = async (): Promise<void> => {
    if (missingConfig(config).length) return;
    try {
      const zs = await monitoredZones();
      zones = await Promise.all(zs.slice(0, 10).map((z) => zoneSummary(api, z.id, z.name, 24)));
      try { workers = await workerSummary(api, await account(), 24); } catch { workers = []; }
      // alerts on the last hour
      const hourly = await Promise.all(zs.slice(0, 10).map((z) => zoneSummary(api, z.id, z.name, 1)));
      const candidates = [
        ...hourly.map((h) => ({ name: h.zone, requests: h.requests, errors: h.status5xx })),
        ...(await workerSummary(api, await account(), 1).catch(() => [])).map((w) => ({ name: `Worker ${w.script}`, requests: w.requests, errors: w.errors })),
      ];
      const hourKey = new Date().toISOString().slice(0, 13);
      for (const c of candidates) {
        const msg = checkAlert(c, config.alert5xxPercent, config.alertMinRequests);
        const key = `${hourKey}:${c.name}`;
        if (msg && !alerted.has(key)) {
          alerted.add(key);
          alerts.unshift({ at: new Date().toISOString(), message: msg });
          alerts.splice(50);
          ctx.ui.notify(`Cloudflare: ${msg}`, "warning");
        }
      }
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
    if (config.alertPollMinutes > 0) {
      timer = setInterval(() => void refresh(), config.alertPollMinutes * 60_000);
      timer.unref?.();
    }
  }
  schedule();
  void refresh();

  // Commands
  ctx.rpc.handle("cloudflare.verify", async () => {
    requireReady();
    try {
      const v = await api.verifyToken();
      tokenOk = v.status === "active";
      const [zs, accts] = await Promise.all([api.zones().catch(() => []), api.accounts().catch(() => [])]);
      ctx.ui.notify(`Token ${v.status}: ${zs.length} zone(s), ${accts.length} account(s)`, tokenOk ? "success" : "warning");
      return { status: v.status, zones: zs.map((z) => z.name), accounts: accts.map((a) => ({ id: a.id, name: a.name })) };
    } catch (err) {
      tokenOk = false;
      throw err;
    } finally {
      refreshPanel();
    }
  });
  ctx.rpc.handle("cloudflare.refresh", async () => { requireReady(); await refresh(); return { ok: !lastError, error: lastError }; });
  ctx.rpc.handle("cloudflare.tunnels.close-all", async () => ({ closed: await tunnels.closeAll() }));

  // Session actions
  ctx.rpc.handle("cloudflare.expose-dev-server", async (params) => {
    const agentId = (params as { agentId?: string } | null)?.agentId;
    const cwd = await agentCwd(agentId);
    const t = await openTunnel({ port: config.devServerPort, label: path.basename(cwd), owner: agentId ?? null });
    ctx.ui.notify(`localhost:${config.devServerPort} is public at ${t.url}`, "success");
    return t;
  });
  ctx.rpc.handle("cloudflare.share-preview", async (params) => {
    const agentId = (params as { agentId?: string } | null)?.agentId;
    const cwd = await agentCwd(agentId);
    const t = await openTunnel({ dir: cwd, label: path.basename(cwd), owner: agentId ?? null });
    ctx.ui.notify(`Workspace files are public at ${t.url}`, "success");
    return t;
  });
  ctx.rpc.handle("cloudflare.deploy", async (params) => {
    const cwd = await agentCwd((params as { agentId?: string } | null)?.agentId);
    return deploy(cwd, { kind: config.pagesProject ? "pages" : "worker" });
  });

  // Agent tools
  const tool = (id: string, fn: (params: unknown, agentId: string | undefined) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params, rc) => {
      try {
        return await fn(params, rc.agentId);
      } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
      }
    });

  tool("tunnel_open", async (p, agentId) => {
    const a = parseTunnelOpen(p);
    const cwd = await agentCwd(agentId);
    const dir = a.path !== undefined ? resolveInside(cwd, a.path, path.join) : undefined;
    const t = await openTunnel({ port: a.port, dir, label: a.subdomain ?? path.basename(dir ?? cwd), owner: agentId ?? null });
    return { id: t.id, url: t.url, target: t.target, mode: t.mode };
  });
  tool("tunnel_list", async () => ({ tunnels: tunnels.list() }));
  tool("tunnel_close", async (p, agentId) => {
    const id = (p as { id?: unknown } | null)?.id;
    if (typeof id !== "string") throw new ToolError("id is required");
    const t = tunnels.get(id);
    if (!t) throw new ToolError(`No open tunnel ${id}`);
    if (t.owner && agentId && t.owner !== agentId) throw new ToolError("That tunnel belongs to another agent");
    return { closed: await tunnels.close(id) };
  });
  tool("deploy", async (p, agentId) => {
    if (!config.agentDeploys) throw new ToolError("The host owner has not allowed agent deploys (Cloudflare settings → Let agents deploy).");
    const rec = await deploy(await agentCwd(agentId), parseDeploy(p));
    return rec;
  });
  tool("deployments", async () => {
    requireReady();
    const acct = await account();
    const [projects, scripts] = await Promise.all([api.pagesProjects(acct).catch(() => []), api.workerScripts(acct).catch(() => [])]);
    const pages = await Promise.all(
      projects.slice(0, 10).map(async (pr) => ({
        project: pr.name,
        subdomain: pr.subdomain,
        deployments: (await api.pagesDeployments(acct, pr.name).catch(() => [])).map((d) => ({
          url: d.url, environment: d.environment, created: d.created_on,
          status: d.latest_stage ? `${d.latest_stage.name}:${d.latest_stage.status}` : null,
          branch: d.deployment_trigger?.metadata?.branch ?? null,
        })),
      })),
    );
    return { pages, workers: scripts.map((s) => ({ name: s.id, modified: s.modified_on })), local: deploys };
  });
  tool("dns_list", async (p) => {
    requireReady();
    const { zone } = parseZoneArg(p);
    if (!zone) return { zones: (await api.zones()).map((z) => ({ id: z.id, name: z.name, status: z.status })) };
    const z = await api.zone(zone);
    return { zone: z.name, records: await api.dnsRecords(z.id) };
  });
  tool("dns_write", async (p) => {
    if (!config.agentDnsWrites) throw new ToolError("The host owner has not allowed agent DNS changes (Cloudflare settings → Let agents change DNS).");
    const w = parseDnsWrite(p);
    const z = await api.zone(w.zone);
    const r = w.action === "create" ? await api.createDns(z.id, w.record)
      : w.action === "update" ? await api.updateDns(z.id, w.id!, w.record)
      : await api.deleteDns(z.id, w.id!);
    ctx.ui.notify(`DNS ${w.action} in ${z.name}${w.record.name ? `: ${w.record.name}` : ""}`, "info");
    return r;
  });
  tool("analytics", async (p) => {
    requireReady();
    const a = parseZoneArg(p);
    const zs = a.zone ? [await api.zone(a.zone)] : (await monitoredZones()).slice(0, 10);
    return {
      hours: a.hours,
      zones: await Promise.all(zs.map((z) => zoneSummary(api, z.id, z.name, a.hours))),
      workers: await workerSummary(api, await account(), a.hours).catch(() => []),
    };
  });

  ctx.rpc.handle("panel.cloudflare.render", async () => ({
    kind: "markdown",
    markdown: renderPanel({ missing: missingConfig(config), tokenOk, tunnels: tunnels.list(), deploys, zones, workers, alerts, lastError, lastRefreshAt }),
  }));

  stop = async () => {
    if (timer) clearInterval(timer);
    await tunnels.closeAll();
  };
  ctx.signal.addEventListener("abort", () => void stop?.(), { once: true });
  ctx.log.info("cloudflare: activated", { missing: missingConfig(config), tunnelMode: config.tunnelMode });
}

export async function deactivate(): Promise<void> {
  await stop?.();
  stop = null;
}
