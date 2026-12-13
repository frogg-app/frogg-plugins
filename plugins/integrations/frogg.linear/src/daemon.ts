// frogg.linear: daemon entry. Issue lookup, search, create, comment and state updates for agents.
import type { PluginContext } from "@frogg/plugin-api";
import { LinearApi, findState, type IssueSummary, type Viewer } from "./api.ts";
import { missingConfig, parseConfig, type LinearConfig } from "./config.ts";
import { renderPanel } from "./panel.ts";
import { ToolError, issueFilter, issueFromBranch, parseComment, parseCreate, parseIssueId, parseSearch, parseUpdate } from "./tools.ts";

let stop: (() => void) | null = null;

const brief = (i: IssueSummary) => ({
  id: i.identifier, title: i.title, url: i.url, state: i.state.name, priority: i.priority,
  assignee: i.assignee?.name ?? null, team: i.team.key, updated: i.updatedAt,
});

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: LinearConfig = parseConfig(await ctx.settings.all());
  const api = new LinearApi({ key: () => config.apiKey, fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }) });
  const refreshPanel = () => ctx.ui.refreshPanel("linear");

  let viewer: Viewer | null = null;
  let keyOk: boolean | null = null;
  let issues: IssueSummary[] = [];
  let lastError: string | null = null;
  let lastRefreshAt: string | null = null;

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(" and ")} in the Linear plugin settings first`);
  };
  const me = async (): Promise<Viewer> => (viewer ??= await api.viewer());

  const refresh = async (): Promise<void> => {
    if (missingConfig(config).length) return;
    try {
      await me();
      issues = await api.myIssues(25);
      keyOk = true;
      lastError = null;
      lastRefreshAt = new Date().toISOString();
      ctx.ui.setBadge("linear", issues.length ? String(issues.length) : null);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if ((err as { status?: number }).status === 401 || /authenticat/i.test(lastError)) keyOk = false;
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
    viewer = null;
    keyOk = null;
    schedule();
    void refresh();
  }));
  schedule();
  void refresh();

  const agentBranch = async (agentId: string | undefined): Promise<string | null> => {
    if (!agentId) throw new ToolError("Call this from an agent session");
    const a = await ctx.agents.get(agentId);
    if (!a) throw new ToolError("Unknown agent");
    if (!a.workspaceId) return null;
    return (await ctx.workspaces.get(a.workspaceId))?.branch ?? null;
  };
  const currentIssue = async (agentId: string | undefined) => {
    const branch = await agentBranch(agentId);
    if (!branch) throw new ToolError("This session's workspace has no branch");
    const keys = (await api.teams()).map((t) => t.key);
    const id = issueFromBranch(branch, keys);
    if (!id) throw new ToolError(`No Linear issue identifier in branch ${branch}`);
    return api.issue(id);
  };

  // Commands
  ctx.rpc.handle("linear.verify", async () => {
    requireReady();
    try {
      viewer = await api.viewer();
      const teams = await api.teams();
      keyOk = true;
      ctx.ui.notify(`Linear key OK: ${viewer.name} in ${viewer.organization.name}, ${teams.length} team(s)`, "success");
      return { user: viewer.name, organization: viewer.organization.name, teams: teams.map((t) => t.key) };
    } catch (err) {
      keyOk = false;
      throw err;
    } finally {
      refreshPanel();
    }
  });
  ctx.rpc.handle("linear.refresh", async () => { requireReady(); await refresh(); return { ok: !lastError, error: lastError }; });

  // Session action
  ctx.rpc.handle("linear.branch-issue", async (params) => {
    requireReady();
    const i = await currentIssue((params as { agentId?: string } | null)?.agentId);
    ctx.ui.notify(`${i.identifier} ${i.title} (${i.state.name}): ${i.url}`, "info");
    return brief(i);
  });

  // Agent tools
  const tool = (id: string, fn: (params: unknown, agentId: string | undefined) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params, rc) => {
      requireReady();
      return fn(params, rc.agentId);
    });

  const detail = async (id: string) => {
    const i = await api.issue(id);
    return {
      ...brief(i), description: i.description ?? "", branch: i.branchName, project: i.project?.name ?? null,
      labels: i.labels.nodes.map((l) => l.name),
      comments: i.comments.nodes.map((c) => ({ by: c.user?.name ?? null, at: c.createdAt, body: c.body })),
    };
  };

  tool("issue_get", async (p) => detail(parseIssueId(p)));
  tool("issue_current", async (_p, agentId) => detail((await currentIssue(agentId)).id));
  tool("issue_search", async (p) => {
    const a = parseSearch(p);
    const viewerId = a.mine ? (await me()).id : undefined;
    if (a.query) {
      // searchIssues takes no filter; filter the text matches locally.
      const f = issueFilter(a, viewerId);
      const hits = await api.searchIssues(a.query, 50);
      const st = a.state?.toLowerCase();
      return {
        issues: hits
          .filter((i) => !a.team || i.team.key === a.team.toUpperCase())
          .filter((i) => (st ? i.state.type === st || i.state.name.toLowerCase() === st : !(f.state && ["completed", "canceled"].includes(i.state.type))))
          .filter((i) => !a.mine || i.assignee?.id === viewerId)
          .slice(0, a.limit)
          .map(brief),
      };
    }
    return { issues: (await api.issues(issueFilter(a, viewerId), a.limit)).map(brief) };
  });
  tool("teams_list", async () => ({
    teams: (await api.teams()).map((t) => ({
      key: t.key, name: t.name,
      states: [...t.states.nodes].sort((a, b) => a.position - b.position).map((s) => ({ name: s.name, type: s.type })),
    })),
  }));
  tool("issue_create", async (p) => {
    if (!config.agentCreateIssues) throw new ToolError("The host owner has not allowed agents to create Linear issues (Linear settings → Let agents create issues).");
    const c = parseCreate(p);
    const teamKey = c.team ?? config.defaultTeam;
    if (!teamKey) throw new ToolError("Give team, or set Default team in the Linear settings");
    const team = await api.team(teamKey);
    const input: Record<string, unknown> = { teamId: team.id, title: c.title };
    if (c.description) input.description = c.description;
    if (c.priority !== undefined) input.priority = c.priority;
    if (c.assignToMe) input.assigneeId = (await me()).id;
    const i = await api.createIssue(input);
    ctx.ui.notify(`Linear: created ${i.identifier} ${i.title}`, "info");
    void refresh();
    return brief(i);
  });
  tool("issue_comment", async (p) => {
    if (!config.agentComments) throw new ToolError("The host owner has not allowed agents to comment on Linear issues (Linear settings → Let agents comment).");
    const c = parseComment(p);
    const i = await api.issue(c.id);
    return api.comment(i.id, c.body);
  });
  tool("issue_update", async (p) => {
    if (!config.agentUpdateIssues) throw new ToolError("The host owner has not allowed agents to update Linear issues (Linear settings → Let agents update issues).");
    const u = parseUpdate(p);
    const cur = await api.issue(u.id);
    const input: Record<string, unknown> = {};
    if (u.state) input.stateId = findState(await api.team(cur.team.key), u.state).id;
    if (u.title) input.title = u.title;
    if (u.description) input.description = u.description;
    if (u.priority !== undefined) input.priority = u.priority;
    if (u.assignToMe !== undefined) input.assigneeId = u.assignToMe ? (await me()).id : null;
    const i = await api.updateIssue(cur.id, input);
    void refresh();
    return brief(i);
  });

  ctx.rpc.handle("panel.linear.render", async () => ({
    kind: "markdown",
    markdown: renderPanel({
      missing: missingConfig(config), keyOk, issues, lastError, lastRefreshAt,
      viewer: viewer ? { name: viewer.name, org: viewer.organization.name } : null,
    }),
  }));

  stop = () => { if (timer) clearInterval(timer); timer = null; };
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  ctx.log.info("linear: activated", { missing: missingConfig(config) });
}

export async function deactivate(): Promise<void> {
  stop?.();
  stop = null;
}
