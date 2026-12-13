// frogg.jira: daemon entry. My-issues panel and agent tools over Jira Cloud REST v3.
import type { PluginContext } from "@frogg/plugin-api";
import { JiraApi, pickTransition } from "./api.ts";
import { textToAdf } from "./adf.ts";
import { apiBase, missingConfig, parseConfig, type JiraConfig } from "./config.ts";
import { renderPanel } from "./panel.ts";
import { ToolError, detail, myIssuesJql, parseComment, parseCreate, parseIssue, parseSearch, parseTransition, summarize } from "./tools.ts";

let stop: (() => void) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: JiraConfig = parseConfig(await ctx.settings.all());
  const api = new JiraApi({
    base: () => apiBase(config),
    email: () => config.email,
    token: () => config.apiToken,
    fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }),
  });
  const refreshPanel = () => ctx.ui.refreshPanel("jira");

  let user: string | null = null;
  let issues: ReturnType<typeof summarize>[] = [];
  let lastError: string | null = null;
  let lastRefreshAt: string | null = null;

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new ToolError(`Set ${missing.join(", ")} in the Jira plugin settings first`);
  };

  const refresh = async (): Promise<void> => {
    if (missingConfig(config).length) return;
    try {
      if (!user) user = (await api.myself()).displayName;
      issues = (await api.search(myIssuesJql(config.defaultProject), 25)).map((i) => summarize(i, config.siteUrl));
      ctx.ui.setBadge("jira", issues.length ? String(issues.length) : null);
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
    user = null;
    schedule();
    void refresh();
  }));
  schedule();
  void refresh();

  // Commands
  ctx.rpc.handle("jira.verify", async () => {
    requireReady();
    const me = await api.myself();
    user = me.displayName;
    ctx.ui.notify(`Jira: signed in as ${me.displayName}`, "success");
    refreshPanel();
    return { accountId: me.accountId, displayName: me.displayName };
  });
  ctx.rpc.handle("jira.refresh", async () => { requireReady(); await refresh(); return { ok: !lastError, error: lastError }; });

  // Agent tools
  const tool = (id: string, fn: (params: unknown) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params) => {
      requireReady();
      return fn(params);
    });
  const requireWrites = () => {
    if (!config.agentWrites) throw new ToolError("The host owner has not allowed agent writes (Jira settings → Let agents comment and transition).");
  };

  tool("jira_search", async (p) => {
    const a = parseSearch(p);
    return { issues: (await api.search(a.jql, a.limit)).map((i) => summarize(i, config.siteUrl)) };
  });
  tool("jira_issue", async (p) => {
    const a = parseIssue(p);
    const [issue, comments, transitions] = await Promise.all([api.issue(a.key), api.comments(a.key, a.comments), api.transitions(a.key).catch(() => [])]);
    return detail(issue, comments, transitions, config.siteUrl);
  });
  tool("jira_my_issues", async () => ({
    issues: (await api.search(myIssuesJql(config.defaultProject), 50)).map((i) => summarize(i, config.siteUrl)),
  }));
  tool("jira_comment", async (p) => {
    requireWrites();
    const a = parseComment(p);
    const c = await api.addComment(a.key, a.body);
    return { key: a.key, commentId: c.id };
  });
  tool("jira_transition", async (p) => {
    requireWrites();
    const a = parseTransition(p);
    const t = pickTransition(await api.transitions(a.key), a.to);
    await api.transition(a.key, t.id);
    if (a.comment) await api.addComment(a.key, a.comment);
    ctx.ui.notify(`Jira: ${a.key} → ${t.to.name}`, "info");
    void refresh();
    return { key: a.key, transition: t.name, status: t.to.name };
  });
  tool("jira_create_issue", async (p) => {
    if (!config.agentCreate) throw new ToolError("The host owner has not allowed agents to create issues (Jira settings → Let agents create issues).");
    const a = parseCreate(p, { project: config.defaultProject, type: config.defaultIssueType });
    const fields: Record<string, unknown> = { project: { key: a.project }, issuetype: { name: a.type }, summary: a.summary };
    if (a.description) fields.description = textToAdf(a.description);
    if (a.parent) fields.parent = { key: a.parent };
    if (a.labels) fields.labels = a.labels;
    const r = await api.createIssue(fields);
    ctx.ui.notify(`Jira: created ${r.key}`, "success");
    return { key: r.key, url: `${config.siteUrl}/browse/${r.key}` };
  });

  ctx.rpc.handle("panel.jira.render", async () => ({
    kind: "markdown",
    markdown: renderPanel({ missing: missingConfig(config), user, issues, lastError, lastRefreshAt }),
  }));

  stop = () => { if (timer) clearInterval(timer); timer = null; };
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  ctx.log.info("jira: activated", { missing: missingConfig(config), scoped: Boolean(config.cloudId) });
}

export async function deactivate(): Promise<void> {
  stop?.();
  stop = null;
}
