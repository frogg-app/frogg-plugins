// frogg.vercel: daemon entry. Projects, deployments, build logs, env names, failure alerts, CLI deploys.
import { spawn } from "node:child_process";
import path from "node:path";
import type { PluginContext } from "@frogg/plugin-api";
import { VercelApi, deploymentState, formatBuildLog, type Deployment } from "./api.ts";
import { missingConfig, parseConfig, resolveInside, type VercelConfig } from "./config.ts";
import { runVercel, vercelArgs, type DeployRecord } from "./deploy.ts";
import { newFailures, renderPanel } from "./panel.ts";
import { ToolError, parseBuildLogsArgs, parseDeployArgs, parseDeploymentsArgs, parseIdArg, parseProjectArg } from "./tools.ts";

let stop: (() => void) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: VercelConfig = parseConfig(await ctx.settings.all());
  const api = new VercelApi({
    token: () => config.token,
    teamId: () => config.teamId,
    fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }),
  });
  const refreshPanel = () => ctx.ui.refreshPanel("vercel");

  let tokenOk: boolean | null = null;
  let account: string | null = null;
  let lastError: string | null = null;
  let lastRefreshAt: string | null = null;
  let recent: Deployment[] = [];
  const deploys: DeployRecord[] = [];
  const alerts: { at: string; message: string }[] = [];
  const seenFailures = new Set<string>();
  let firstPoll = true;

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(" and ")} in the Vercel plugin settings first`);
  };

  const projectId = async (nameOrId: string | undefined): Promise<string | undefined> => {
    const p = nameOrId ?? (config.defaultProject || undefined);
    return p ? (await api.project(p)).id : undefined;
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

  const deploy = async (cwd: string, o: { path?: string; production: boolean }): Promise<DeployRecord> => {
    requireReady();
    const dir = resolveInside(cwd, o.path, path.join);
    const rec: DeployRecord = { target: path.basename(dir), production: o.production, status: "running", url: null, at: new Date().toISOString() };
    deploys.unshift(rec);
    deploys.splice(20);
    refreshPanel();
    try {
      const r = await runVercel(
        (cmd, a, opts) => spawn(cmd, a, { ...opts, stdio: ["ignore", "pipe", "pipe"] }),
        config.vercelCommand, vercelArgs({ production: o.production, teamId: config.teamId }),
        { cwd: dir, token: config.token },
      );
      rec.status = r.ok ? "success" : "failed";
      rec.url = r.url;
      if (!r.ok) rec.error = r.output.trim().split("\n").slice(-3).join(" ").slice(0, 300);
      ctx.ui.notify(r.ok ? `Deployed ${rec.target}${r.url ? `: ${r.url}` : ""}` : `Vercel deploy of ${rec.target} failed`, r.ok ? "success" : "error");
      if (r.ok) void refresh();
      return rec;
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
      recent = await api.deployments({ projectId: await projectId(undefined), limit: 20 });
      const failed = newFailures(recent, seenFailures, firstPoll);
      firstPoll = false;
      for (const d of failed) {
        const msg = `${d.name}: ${d.target ?? "preview"} deployment failed${d.meta?.githubCommitRef ? ` on ${d.meta.githubCommitRef}` : ""} (${d.uid})`;
        alerts.unshift({ at: new Date().toISOString(), message: msg });
        alerts.splice(50);
        if (config.alertOnFailure) ctx.ui.notify(`Vercel: ${msg}`, "warning");
      }
      ctx.ui.setBadge("vercel", recent.some((d) => deploymentState(d) === "BUILDING") ? "…" : null);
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

  ctx.settings.onChange(() => void ctx.settings.all().then((raw) => {
    config = parseConfig(raw);
    firstPoll = true;
    schedule();
    void refresh();
  }));
  schedule();
  void refresh();

  // Commands
  ctx.rpc.handle("vercel.verify", async () => {
    requireReady();
    try {
      const u = await api.user();
      const projects = await api.projects();
      tokenOk = true;
      account = config.teamId ? `${u.username} (team ${config.teamId})` : u.username;
      ctx.ui.notify(`Vercel token OK: ${account}, ${projects.length} project(s)`, "success");
      return { user: u.username, team: config.teamId || null, projects: projects.map((p) => p.name) };
    } catch (err) {
      tokenOk = false;
      throw err;
    } finally {
      refreshPanel();
    }
  });
  ctx.rpc.handle("vercel.refresh", async () => { requireReady(); await refresh(); return { ok: !lastError, error: lastError }; });

  // Session action: always a preview deploy.
  ctx.rpc.handle("vercel.deploy-preview", async (params) => {
    const cwd = await agentCwd((params as { agentId?: string } | null)?.agentId);
    return deploy(cwd, { production: false });
  });

  // Agent tools
  const tool = (id: string, fn: (params: unknown, agentId: string | undefined) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params, rc) => {
      requireReady();
      return fn(params, rc.agentId);
    });

  tool("projects", async (p) => {
    const search = (p as { search?: unknown } | null)?.search;
    const list = await api.projects(typeof search === "string" ? search : undefined);
    return {
      projects: list.map((x) => ({
        id: x.id, name: x.name, framework: x.framework ?? null,
        production: x.targets?.production?.url ? `https://${x.targets.production.url}` : null,
      })),
    };
  });
  tool("deployments", async (p) => {
    const a = parseDeploymentsArgs(p);
    const list = await api.deployments({ ...a, projectId: await projectId(a.project) });
    return {
      deployments: list.map((d) => ({
        id: d.uid, project: d.name, state: deploymentState(d), target: d.target ?? "preview",
        url: d.url ? `https://${d.url}` : null, created: new Date(d.created).toISOString(),
        branch: d.meta?.githubCommitRef ?? null, commit: d.meta?.githubCommitMessage?.split("\n")[0] ?? null,
      })),
      local: deploys,
    };
  });
  tool("deployment", async (p) => {
    const d = await api.deployment(parseIdArg(p));
    return {
      id: d.id, project: d.name, state: d.readyState, target: d.target ?? "preview", url: `https://${d.url}`,
      created: new Date(d.createdAt).toISOString(), errorCode: d.errorCode ?? null, errorMessage: d.errorMessage ?? null,
      aliases: d.alias ?? [], branch: d.meta?.githubCommitRef ?? null, commit: d.meta?.githubCommitSha ?? null,
    };
  });
  tool("build_logs", async (p) => {
    const a = parseBuildLogsArgs(p);
    const log = formatBuildLog(await api.buildEvents(a.id), a.lines, a.errorsOnly);
    return { id: a.id, log: config.token ? log.split(config.token).join("***") : log };
  });
  tool("env_list", async (p) => {
    const id = await projectId(parseProjectArg(p));
    if (!id) throw new ToolError("Name a project (or set Default project)");
    return { envs: await api.envNames(id) };
  });
  tool("deploy", async (p, agentId) => deploy(await agentCwd(agentId), parseDeployArgs(p, config)));

  ctx.rpc.handle("panel.vercel.render", async () => ({
    kind: "markdown",
    markdown: renderPanel({ missing: missingConfig(config), tokenOk, account, deployments: recent, deploys, alerts, lastError, lastRefreshAt }),
  }));

  stop = () => { if (timer) clearInterval(timer); timer = null; };
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  ctx.log.info("vercel: activated", { missing: missingConfig(config), team: config.teamId || null });
}

export async function deactivate(): Promise<void> {
  stop?.();
  stop = null;
}
