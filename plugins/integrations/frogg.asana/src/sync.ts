// Two-way sync between one Frogg project's to-dos and one Asana project, plus @frogg comment →
// agent → result comment. State lives in dataDir/state.json.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { PluginContext, PluginTodo } from "@frogg/plugin-api";
import type { AsanaClient, AsanaStory, AsanaTask } from "./asana.ts";
import { isAllowedUser, type AsanaConfig } from "./config.ts";

export interface Fields {
  title: string;
  notes: string;
  done: boolean;
}

export interface Link {
  taskGid: string;
  /** Last values both sides agreed on. */
  snapshot: Fields;
  /** Comment story gids already handled. */
  seenStories: string[];
  /** Frogg progress notes already mirrored to Asana. */
  seenProgress: number;
  /** Set once existing comments were recorded as seen, so history is never replayed. */
  primed?: boolean;
}

export interface AsanaState {
  links: Record<string, Link>;
  /** agentId → task gid, for posting results back. */
  agents: Record<string, string>;
}

export const emptyState = (): AsanaState => ({ links: {}, agents: {} });

export const NOTE_PREFIX = "Asana";
export const COMMENT_PREFIX = "[Frogg]";
export const TRIGGER = /^\s*@frogg\b[:,]?\s*/i;
const MAX_COMMENT = 60000;

export const todoFields = (t: PluginTodo): Fields => ({
  title: t.title,
  notes: t.description ?? "",
  done: t.status === "done",
});
export const taskFields = (t: AsanaTask): Fields => ({ title: t.name, notes: t.notes ?? "", done: t.completed });

/**
 * Three-way merge against the last agreed snapshot. Each field takes whichever side changed;
 * when both changed, Asana wins (it is the human-facing side).
 */
export function merge(snapshot: Fields, frogg: Fields, asana: Fields) {
  const out = { ...snapshot };
  const toAsana: Partial<Fields> = {};
  const toFrogg: Partial<Fields> = {};
  for (const k of ["title", "notes", "done"] as const) {
    const fc = frogg[k] !== snapshot[k];
    const ac = asana[k] !== snapshot[k];
    if (ac) {
      (out as Record<string, unknown>)[k] = asana[k];
      if (frogg[k] !== asana[k]) (toFrogg as Record<string, unknown>)[k] = asana[k];
    } else if (fc) {
      (out as Record<string, unknown>)[k] = frogg[k];
      (toAsana as Record<string, unknown>)[k] = frogg[k];
    }
  }
  return { merged: out, toAsana, toFrogg };
}

export function agentPrompt(task: AsanaTask, ask: string): string {
  return [
    ask || "Work on this Asana task.",
    "",
    `Asana task: ${task.name}${task.permalink_url ? ` (${task.permalink_url})` : ""}`,
    task.notes ? `\n${task.notes}` : "",
    "",
    `Use the asana_task tool with taskGid ${task.gid} to re-read the task and its comments.`,
  ].join("\n");
}

export function resultComment(reason: string, message: string | null): string {
  const head = reason === "error" ? `${COMMENT_PREFIX} Agent stopped with an error.` : `${COMMENT_PREFIX} Agent finished.`;
  const body = (message ?? "").trim() || "(no final message)";
  return `${head}\n\n${body}`.slice(0, MAX_COMMENT);
}

export interface SyncDeps {
  ctx: PluginContext;
  asana: AsanaClient;
  config: () => AsanaConfig;
  dataDir: string;
}

export class AsanaSync {
  state: AsanaState = emptyState();
  meGid: string | null = null;
  lastError: string | null = null;
  lastSyncAt: string | null = null;
  readonly notices: string[] = [];
  private running: Promise<void> | null = null;
  private readonly file: string;

  private readonly deps: SyncDeps;
  constructor(deps: SyncDeps) {
    this.deps = deps;
    this.file = path.join(deps.dataDir, "state.json");
  }

  async load(): Promise<void> {
    try {
      this.state = { ...emptyState(), ...JSON.parse(await fs.readFile(this.file, "utf8")) };
    } catch {
      this.state = emptyState();
    }
  }

  async save(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(`${this.file}.tmp`, JSON.stringify(this.state, null, 2));
    await fs.rename(`${this.file}.tmp`, this.file);
  }

  async reset(): Promise<void> {
    this.state = { links: {}, agents: this.state.agents };
    await this.save();
  }

  private notice(text: string): void {
    this.notices.unshift(text);
    this.notices.length = Math.min(this.notices.length, 8);
  }

  async projectId(): Promise<string> {
    const want = this.deps.config().froggProject;
    const projects = await this.deps.ctx.workspaces.listProjects();
    const p = projects.find((x) => x.id === want) ?? projects.find((x) => x.name.toLowerCase() === want.toLowerCase());
    if (!p) throw new Error(`Frogg project "${want}" not found`);
    return p.id;
  }

  /** One sync pass; concurrent callers share it. */
  sync(): Promise<void> {
    this.running ??= this.pass()
      .then(
        () => {
          this.lastError = null;
          this.lastSyncAt = new Date().toISOString();
        },
        (err) => {
          this.lastError = err instanceof Error ? err.message : String(err);
          this.deps.ctx.log.warn("asana sync failed", { error: this.lastError });
        },
      )
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async pass(): Promise<void> {
    const { ctx, asana } = this.deps;
    const config = this.deps.config();
    this.meGid ??= (await asana.me()).gid;
    const projectId = await this.projectId();
    const todos = await ctx.todos.list(projectId);
    const tasks = await asana.projectTasks(config.asanaProject);
    const taskByGid = new Map(tasks.map((t) => [t.gid, t]));
    const linkedTasks = new Set(Object.values(this.state.links).map((l) => l.taskGid));
    const actor = { actor: "plugin:frogg.asana" };

    // Existing links.
    for (const todo of todos) {
      const link = this.state.links[todo.id];
      if (!link) continue;
      const task = taskByGid.get(link.taskGid);
      if (!task) {
        delete this.state.links[todo.id];
        continue;
      }
      const { merged, toAsana, toFrogg } = merge(link.snapshot, todoFields(todo), taskFields(task));
      if (Object.keys(toAsana).length) {
        await asana.updateTask(task.gid, {
          ...(toAsana.title !== undefined ? { name: toAsana.title } : {}),
          ...(toAsana.notes !== undefined ? { notes: toAsana.notes } : {}),
          ...(toAsana.done !== undefined ? { completed: toAsana.done } : {}),
        });
      }
      if (toFrogg.title !== undefined || toFrogg.notes !== undefined) {
        await ctx.todos.update(
          projectId,
          todo.id,
          {
            ...(toFrogg.title !== undefined ? { title: toFrogg.title } : {}),
            ...(toFrogg.notes !== undefined ? { description: toFrogg.notes } : {}),
          },
          actor,
        );
      }
      if (toFrogg.done !== undefined) {
        await ctx.todos.setStatus(projectId, todo.id, toFrogg.done ? "done" : "ready", actor);
      }
      link.snapshot = merged;
    }

    // New on either side: link by exact title first, else create the counterpart.
    for (const todo of todos) {
      if (this.state.links[todo.id]) continue;
      let task = tasks.find((t) => !linkedTasks.has(t.gid) && t.name === todo.title);
      task ??= await asana.createTask(config.asanaProject, {
        name: todo.title,
        notes: todo.description ?? "",
        completed: todo.status === "done",
      });
      linkedTasks.add(task.gid);
      this.state.links[todo.id] = {
        taskGid: task.gid,
        snapshot: todoFields(todo),
        seenStories: [],
        seenProgress: todo.progressCount,
      };
    }
    for (const task of tasks) {
      if (linkedTasks.has(task.gid)) continue;
      const todo = await ctx.todos.create(projectId, { title: task.name, description: task.notes ?? "" }, actor);
      if (task.completed) await ctx.todos.setStatus(projectId, todo.id, "done", actor);
      linkedTasks.add(task.gid);
      this.state.links[todo.id] = { taskGid: task.gid, snapshot: taskFields(task), seenStories: [], seenProgress: 0 };
    }
    await this.save();

    await this.syncComments(projectId, todos, taskByGid);
    await this.save();
  }

  private async syncComments(projectId: string, todos: PluginTodo[], tasks: Map<string, AsanaTask>): Promise<void> {
    const { ctx, asana } = this.deps;
    const config = this.deps.config();
    if (!config.syncComments && !config.startAgents) return;
    const byId = new Map(todos.map((t) => [t.id, t]));
    for (const [todoId, link] of Object.entries(this.state.links)) {
      const task = tasks.get(link.taskGid);
      if (!task) continue;
      const fresh = !link.primed;
      link.primed = true;
      const stories = await asana.comments(link.taskGid);
      for (const story of stories) {
        if (link.seenStories.includes(story.gid)) continue;
        link.seenStories.push(story.gid);
        // First look at a task: mark history seen without replaying it.
        if (fresh) continue;
        await this.onComment(projectId, todoId, task, story);
      }
      link.seenStories = link.seenStories.slice(-500);

      const todo = byId.get(todoId);
      if (config.syncComments && todo && todo.progressCount > link.seenProgress) {
        const detail = await ctx.todos.get(projectId, todoId);
        for (const p of detail.progress.slice(link.seenProgress)) {
          if (p.note.startsWith(`${NOTE_PREFIX} `)) continue;
          const posted = await asana.comment(link.taskGid, `${COMMENT_PREFIX} ${p.note}`);
          link.seenStories.push(posted.gid);
        }
        link.seenProgress = detail.progress.length;
      }
    }
  }

  private async onComment(projectId: string, todoId: string, task: AsanaTask, story: AsanaStory): Promise<void> {
    const { ctx } = this.deps;
    const config = this.deps.config();
    if (story.text.startsWith(COMMENT_PREFIX)) return;
    const who = story.created_by?.name ?? "someone";
    if (TRIGGER.test(story.text) && config.startAgents) {
      if (!ctx.host.remoteControl) {
        this.notice(`Ignored @frogg from ${who}: remote control is off for this plugin`);
        return;
      }
      if (!isAllowedUser(config, story.created_by, this.meGid)) {
        this.notice(`Ignored @frogg from ${who}: not an allowed Asana user`);
        return;
      }
      await this.startAgent(projectId, task, story.text.replace(TRIGGER, ""), `asana:${who}`);
      return;
    }
    if (config.syncComments) {
      await ctx.todos.addNote(projectId, todoId, `${NOTE_PREFIX} ${who}: ${story.text}`, { actor: `asana:${who}` });
      const link = this.state.links[todoId];
      if (link) link.seenProgress += 1;
    }
  }

  async startAgent(projectId: string, task: AsanaTask, ask: string, actor: string): Promise<string> {
    const { ctx, asana } = this.deps;
    const workspaces = await ctx.workspaces.list(projectId);
    const ws = workspaces[0];
    if (!ws) throw new Error("The Frogg project has no workspace to run an agent in");
    const agent = await ctx.agents.create({
      workspaceId: ws.id,
      provider: this.deps.config().provider,
      title: task.name.slice(0, 120),
      labels: { asanaTask: task.gid },
      prompt: agentPrompt(task, ask),
      actor,
    });
    this.state.agents[agent.id] = task.gid;
    await this.save();
    const posted = await asana.comment(task.gid, `${COMMENT_PREFIX} Started an agent on this task (${agent.id.slice(0, 8)}).`);
    const link = Object.values(this.state.links).find((l) => l.taskGid === task.gid);
    link?.seenStories.push(posted.gid);
    this.notice(`Started agent ${agent.id.slice(0, 8)} for "${task.name}"`);
    return agent.id;
  }

  /** Posts the agent's final answer back to its task. Returns whether the agent was ours. */
  async onAgentAttention(agentId: string, reason: string, message: string | null): Promise<boolean> {
    if (reason === "permission") return false;
    const taskGid = this.state.agents[agentId];
    if (!taskGid) return false;
    const text = message ?? (await this.deps.ctx.agents.getLastAssistantMessage(agentId));
    const posted = await this.deps.asana.comment(taskGid, resultComment(reason, text));
    const link = Object.values(this.state.links).find((l) => l.taskGid === taskGid);
    link?.seenStories.push(posted.gid);
    await this.save();
    return true;
  }
}
