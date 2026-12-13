import { test } from "node:test";
import assert from "node:assert/strict";
import { VercelApi, formatBuildLog, normalizeDeploymentRef } from "../src/api.ts";

function fake(routes: Record<string, unknown>, calls: string[] = [], team = "") {
  return new VercelApi({
    token: () => "tok",
    teamId: () => team,
    fetch: async (url, init) => {
      calls.push(url.replace("https://api.vercel.com", ""));
      assert.equal((init?.headers as Record<string, string>).authorization, "Bearer tok");
      const u = new URL(url);
      const hit = routes[u.pathname];
      if (hit === undefined) return new Response(JSON.stringify({ error: { code: "not_found", message: "nope" } }), { status: 404 });
      return new Response(JSON.stringify(hit));
    },
  });
}

test("team id vs slug and query params", async () => {
  const calls: string[] = [];
  await fake({ "/v6/deployments": { deployments: [] } }, calls, "team_abc").deployments({ projectId: "prj_1", state: "ERROR" });
  assert.match(calls[0]!, /teamId=team_abc/);
  assert.match(calls[0]!, /projectId=prj_1/);
  assert.match(calls[0]!, /state=ERROR/);
  await fake({ "/v9/projects": { projects: [] } }, calls, "acme").projects();
  assert.match(calls[1]!, /slug=acme/);
  await fake({ "/v9/projects": { projects: [] } }, calls).projects();
  assert.doesNotMatch(calls[2]!, /team|slug/);
});

test("errors surface Vercel messages", async () => {
  await assert.rejects(fake({}).user(), /nope/);
});

test("env values are stripped", async () => {
  const envs = await fake({ "/v10/projects/p/env": { envs: [{ id: "e", key: "DB_URL", value: "secret", type: "encrypted", target: ["production"] }] } }).envNames("p");
  assert.deepEqual(envs, [{ id: "e", key: "DB_URL", target: ["production"], type: "encrypted", gitBranch: undefined }]);
  assert.ok(!JSON.stringify(envs).includes("secret"));
});

test("build events: array or wrapped, URL refs", async () => {
  const calls: string[] = [];
  const ev = [{ type: "stdout", text: "a" }];
  assert.deepEqual(await fake({ "/v3/deployments/x.vercel.app/events": ev }, calls).buildEvents("https://x.vercel.app/path"), ev);
  assert.deepEqual(await fake({ "/v3/deployments/dpl_1/events": { events: ev } }).buildEvents("dpl_1"), ev);
  assert.equal(normalizeDeploymentRef("x.vercel.app/foo"), "x.vercel.app");
});

test("formatBuildLog tails and filters", () => {
  const events = [
    { type: "command", text: "npm run build" },
    { type: "stdout", payload: { text: "compiling\nok" } },
    { type: "delimiter", text: "---" },
    { type: "stderr", text: "Type error: x" },
    { type: "stdout", text: "Build failed" },
  ];
  assert.equal(formatBuildLog(events, 2), "Type error: x\nBuild failed");
  assert.equal(formatBuildLog(events, 100, true), "Type error: x\nBuild failed");
  assert.equal(formatBuildLog(events, 100).split("\n").length, 5);
});
