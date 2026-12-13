// frogg.sentry: daemon entry. Issue triage for agents, a panel and new-issue alerts.
import type { PluginContext } from "@frogg/plugin-api";
import { SentryApi, projectIds, type Project } from "./api.ts";
import { missingConfig, parseConfig, type SentryConfig } from "./config.ts";
import { eventSummary, issueSummary } from "./format.ts";
import { renderPanel } from "./panel.ts";
import { ToolError, parseIssueId, parseIssueUpdate, parseIssuesList } from "./tools.ts";

let stop: (() => void) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: SentryConfig = parseConfig(await ctx.settings.all());
  const api = new SentryApi({
    token: () => config.authToken,
    baseUrl: () => config.baseUrl,
    org: () => config.organization,
    fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }),
  });
  const refreshPanel = () => ctx.ui.refreshPanel("sentry");

  let tokenOk: boolean | null = null;
  let lastError: string | null = null;
  let lastRefreshAt: string | null = null;
  let issues: ReturnType<typeof issueSummary>[] = [];
  const alerts: { at: string; message: string }[] = [];
  let seen: Set<string> | null = null; // null until the first poll, so existing issues don't alert
  let projectCache: { at: number; list: Project[] } | null = null;

  const projects = async (): Promise<Project[]> => {
    if (projectCache && Date.now() - projectCache.at < 10 * 60_000) return projectCache.list;
    const list = await api.projects();
    projectCache = { at: Date.now(), list };
    return list;
  };
  const scopedIds = async (project?: string) => {
    const slugs = project ? [project] : config.projects;
    return slugs.length ? projectIds(await projects(), slugs) : [];
  };

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(" and ")} in the Sentry plugin settings first`);
  };

  const refresh = async (): Promise<void> => {
    if (missingConfig(config).length) return;
    try {
      const ids = await scopedIds();
      const list = await api.issues({ projectIds: ids, environment: config.environment, statsPeriod: "14d", limit: 25 });
      issues = list.map(issueSummary);
      const fresh = await api.issues({ projectIds: ids, environment: config.environment, query: config.alertQuery, statsPeriod: "24h", sort: "new", limit: 25 });
      if (seen) {
        for (const i of fresh.filter((i) => !seen!.has(i.id)).reverse()) {
          const msg = `${i.shortId} ${i.title.slice(0, 120)} (${i.project.slug})`;
          alerts.unshift({ at: new Date().toISOString(), message: msg });
          ctx.ui.notify(`Sentry: new issue ${msg}`, i.level === "fatal" || i.level === "error" ? "warning" : "info");
        }
        alerts.splice(50);
      }
      seen = new Set([...(seen ?? []), ...fresh.map((i) => i.id)]);
      ctx.ui.setBadge("sentry", issues.length ? String(issues.length >= 25 ? "25+" : issues.length) : null);
      tokenOk = true;
      lastError = null;
      lastRefreshAt = new Date().toISOString();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if ((err as { status?: number }).status === 401) tokenOk = false;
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

  ctx.settings.onChange(() => void ctx.settings.all().then((raw) => {
    config = parseConfig(raw);
    projectCache = null;
    seen = null;
    tokenOk = null;
    schedule();
    void refresh();
  }));
  schedule();
  void refresh();

  // Commands
  ctx.rpc.handle("sentry.verify", async () => {
    requireReady();
    try {
      const org = await api.organization();
      const ps = await api.projects();
      tokenOk = true;
      ctx.ui.notify(`Sentry token OK: ${org.name}, ${ps.length} project(s)`, "success");
      return { organization: org.slug, projects: ps.map((p) => p.slug) };
    } catch (err) {
      tokenOk = false;
      throw err;
    } finally {
      refreshPanel();
    }
  });
  ctx.rpc.handle("sentry.refresh", async () => { requireReady(); await refresh(); return { ok: !lastError, error: lastError }; });

  // Agent tools
  const tool = (id: string, fn: (params: unknown) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params) => {
      requireReady();
      return fn(params);
    });

  tool("projects", async () => ({
    organization: config.organization,
    projects: (await projects()).map((p) => ({ id: p.id, slug: p.slug, name: p.name, platform: p.platform ?? null })),
  }));
  tool("issues", async (p) => {
    const a = parseIssuesList(p);
    const list = await api.issues({
      projectIds: await scopedIds(a.project),
      query: a.query,
      environment: a.environment ?? config.environment,
      statsPeriod: a.statsPeriod,
      sort: a.sort,
      limit: a.limit,
    });
    return { issues: list.map(issueSummary) };
  });
  tool("issue", async (p) => {
    const issue = await api.issue(parseIssueId(p));
    const event = await api.latestEvent(issue.id).catch((err) => ({ error: err instanceof Error ? err.message : String(err) }));
    return { issue: issueSummary(issue), latestEvent: "error" in event ? event : eventSummary(event) };
  });
  tool("issue_update", async (p) => {
    if (!config.agentIssueWrites)
      throw new ToolError("The host owner has not allowed agents to change issues (Sentry settings → Let agents resolve and assign issues).");
    const { issue, update } = parseIssueUpdate(p);
    const target = await api.issue(issue);
    const r = await api.updateIssue(target.id, update);
    ctx.ui.notify(`Sentry: ${target.shortId} updated${r.status ? ` (${r.status})` : ""}`, "info");
    void refresh();
    return { id: target.id, shortId: target.shortId, status: r.status ?? null, assignedTo: r.assignedTo ?? null };
  });
  tool("releases", async (p) => {
    const project = (p as { project?: unknown } | null)?.project;
    const rs = await api.releases(await scopedIds(typeof project === "string" && project ? project : undefined), 10);
    return {
      releases: rs.map((r) => ({ version: r.version, created: r.dateCreated, released: r.dateReleased ?? null, newIssues: r.newGroups ?? 0, projects: r.projects?.map((x) => x.slug) ?? [] })),
    };
  });

  ctx.rpc.handle("panel.sentry.render", async () => ({
    kind: "markdown",
    markdown: renderPanel({ missing: missingConfig(config), org: config.organization, baseUrl: config.baseUrl, tokenOk, issues, alerts, lastError, lastRefreshAt }),
  }));

  stop = () => { if (timer) clearInterval(timer); timer = null; };
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  ctx.log.info("sentry: activated", { missing: missingConfig(config), baseUrl: config.baseUrl });
}

export async function deactivate(): Promise<void> {
  stop?.();
  stop = null;
}
