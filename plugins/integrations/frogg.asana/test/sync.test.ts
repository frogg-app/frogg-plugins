import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PluginContext, PluginTodo } from "@frogg/plugin-api";
import type { AsanaClient, AsanaStory, AsanaTask } from "../src/asana.ts";
import { isAllowedUser, missingConfig, parseConfig, projectGid } from "../src/config.ts";
import { AsanaSync, merge, resultComment } from "../src/sync.ts";

test("projectGid accepts gids and URLs", () => {
  assert.equal(projectGid("1200"), "1200");
  assert.equal(projectGid("https://app.asana.com/0/1201/list"), "1201");
  assert.equal(projectGid("https://app.asana.com/1/99/project/1202/list/3"), "1202");
  assert.equal(projectGid("nope"), "");
});

test("config defaults and required fields", () => {
  const c = parseConfig({});
  assert.deepEqual(missingConfig(c), ["personal access token", "Asana project", "Frogg project"]);
  assert.equal(c.pollSeconds, 60);
  assert.equal(c.startAgents, true);
  assert.equal(parseConfig({ pollSeconds: "5" }).pollSeconds, 60);
});

test("allowed users: owner, gid or email", () => {
  const c = parseConfig({ allowedUsers: "a@x.com, 77" });
  assert.ok(isAllowedUser(c, { gid: "1" }, "1"));
  assert.ok(isAllowedUser(c, { gid: "77" }, "1"));
  assert.ok(isAllowedUser(c, { gid: "5", email: "A@x.com" }, "1"));
  assert.ok(!isAllowedUser(c, { gid: "5" }, "1"));
  assert.ok(!isAllowedUser(c, null, "1"));
});

test("merge: each side's change flows across, Asana wins conflicts", () => {
  const snap = { title: "a", notes: "", done: false };
  const r = merge(snap, { title: "b", notes: "", done: true }, { title: "c", notes: "n", done: false });
  assert.deepEqual(r.merged, { title: "c", notes: "n", done: true });
  assert.deepEqual(r.toAsana, { done: true });
  assert.deepEqual(r.toFrogg, { title: "c", notes: "n" });
});

test("resultComment marks errors and empty answers", () => {
  assert.match(resultComment("error", null), /error[\s\S]*no final message/);
  assert.match(resultComment("finished", "done it"), /finished\.\n\ndone it$/);
});

function fakes(remote: boolean) {
  const tasks: AsanaTask[] = [{ gid: "900", name: "From Asana", notes: "", completed: false }];
  const stories: Record<string, AsanaStory[]> = {};
  const posted: { gid: string; text: string }[] = [];
  let n = 1000;
  const asana = {
    me: async () => ({ gid: "1", name: "Me" }),
    projectTasks: async () => tasks,
    createTask: async (_p: string, f: Partial<AsanaTask>) => {
      const t = { gid: String(++n), name: f.name ?? "", notes: f.notes ?? "", completed: !!f.completed };
      tasks.push(t);
      return t;
    },
    updateTask: async (gid: string, f: Partial<AsanaTask>) => Object.assign(tasks.find((t) => t.gid === gid)!, f),
    comments: async (gid: string) => stories[gid] ?? [],
    comment: async (gid: string, text: string) => {
      const s = { gid: `s${++n}`, type: "comment", text, created_at: "" };
      posted.push({ gid, text });
      (stories[gid] ??= []).push(s);
      return s;
    },
  } as unknown as AsanaClient;
  const todos: PluginTodo[] = [
    {
      id: "t1",
      projectId: "p1",
      title: "From Frogg",
      description: "",
      category: null,
      priority: "medium",
      status: "ready",
      claimedBy: [],
      progressCount: 0,
      createdAt: "",
      updatedAt: "",
    },
  ];
  const created: unknown[] = [];
  const notes: string[] = [];
  const ctx = {
    log: { warn() {}, info() {} },
    host: { remoteControl: remote },
    workspaces: {
      listProjects: async () => [{ id: "p1", name: "Frogg", rootPath: "/" }],
      list: async () => [{ id: "w1", projectId: "p1", title: "main", cwd: "/", branch: null, kind: "local" }],
    },
    todos: {
      list: async () => todos,
      get: async (_p: string, id: string) => ({ ...todos.find((t) => t.id === id)!, progress: [], plan: null }),
      create: async (_p: string, input: { title: string; description?: string }) => {
        const t = { ...todos[0]!, id: `t${todos.length + 1}`, title: input.title, description: input.description ?? "" };
        todos.push(t);
        return t;
      },
      update: async (_p: string, id: string, patch: { title?: string }) => {
        Object.assign(todos.find((t) => t.id === id)!, patch);
      },
      setStatus: async (_p: string, id: string, status: string) => {
        todos.find((t) => t.id === id)!.status = status;
      },
      addNote: async (_p: string, _id: string, note: string) => {
        notes.push(note);
      },
    },
    agents: {
      create: async (input: unknown) => (created.push(input), { id: "agent-123456789" }),
      getLastAssistantMessage: async () => "All done",
    },
  } as unknown as PluginContext;
  return { asana, ctx, tasks, todos, stories, posted, created, notes };
}

async function setup(remote = true) {
  const f = fakes(remote);
  const dir = await mkdtemp(path.join(tmpdir(), "asana-"));
  const config = parseConfig({ accessToken: "x", asanaProject: "42", froggProject: "Frogg" });
  const sync = new AsanaSync({ ctx: f.ctx, asana: f.asana, config: () => config, dataDir: dir });
  return { ...f, sync, dir };
}

test("first sync links both sides and creates counterparts", async () => {
  const s = await setup();
  await s.sync.sync();
  assert.equal(s.sync.lastError, null);
  assert.ok(s.tasks.some((t) => t.name === "From Frogg"));
  assert.ok(s.todos.some((t) => t.title === "From Asana"));
  assert.equal(Object.keys(s.sync.state.links).length, 2);
});

test("status and title changes sync both ways", async () => {
  const s = await setup();
  await s.sync.sync();
  s.todos[0]!.status = "done";
  const asanaSide = s.tasks.find((t) => t.gid === "900")!;
  asanaSide.name = "Renamed in Asana";
  await s.sync.sync();
  assert.equal(s.tasks.find((t) => t.name === "From Frogg")!.completed, true);
  assert.ok(s.todos.some((t) => t.title === "Renamed in Asana"));
});

test("@frogg comment starts an agent; result is posted back", async () => {
  const s = await setup(true);
  await s.sync.sync();
  (s.stories["900"] ??= []).push({
    gid: "c1",
    type: "comment",
    text: "@frogg fix the bug",
    created_at: "",
    created_by: { gid: "1", name: "Me" },
  });
  await s.sync.sync();
  assert.equal(s.created.length, 1);
  assert.match((s.created[0] as { prompt: string }).prompt, /^fix the bug/);
  assert.ok(await s.sync.onAgentAttention("agent-123456789", "finished", null));
  assert.match(s.posted.at(-1)!.text, /All done/);
});

test("@frogg is ignored without remote control; plain comments become notes", async () => {
  const s = await setup(false);
  await s.sync.sync();
  s.stories["900"] = [];
  s.stories["900"].push(
    { gid: "c1", type: "comment", text: "@frogg go", created_at: "", created_by: { gid: "1", name: "Me" } },
    { gid: "c2", type: "comment", text: "looks good", created_at: "", created_by: { gid: "2", name: "Sam" } },
  );
  await s.sync.sync();
  assert.equal(s.created.length, 0);
  assert.deepEqual(s.notes, ["Asana Sam: looks good"]);
  assert.match(s.sync.notices[0]!, /remote control is off/);
});
