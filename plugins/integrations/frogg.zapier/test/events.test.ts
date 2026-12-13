import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEvent, parseTrigger } from "../src/events.ts";
import { renderPanel } from "../src/panel.ts";

const agent = { id: "a1", provider: "claude", cwd: "/w", status: "idle", title: "Fix bug", branch: "fix/x" };

test("buildEvent is flat and omits the message unless enabled", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  const e = buildEvent({ type: "agent.finished", agent, diff: { additions: 3, deletions: 1 }, message: "done" }, false, now);
  assert.equal(e.event, "agent.finished");
  assert.equal(e.branch, "fix/x");
  assert.equal(e.additions, 3);
  assert.equal("message" in e, false);
  assert.equal("cwd" in e, false);
  const m = buildEvent({ type: "agent.finished", agent, message: "y".repeat(5000) }, true, now);
  assert.equal((m.message as string).length, 4001);
});

test("parseTrigger enforces the allow list and payload shape", () => {
  assert.deepEqual(parseTrigger({ hook: "Deploy", payload: { a: 1 } }, ["deploy"]), { hook: "deploy", payload: { a: 1 } });
  assert.deepEqual(parseTrigger({ hook: "deploy" }, ["deploy"]).payload, {});
  assert.throws(() => parseTrigger({ hook: "deploy" }, []), /not allowed agents/);
  assert.throws(() => parseTrigger({ hook: "other" }, ["deploy"]), /not allowed/);
  assert.throws(() => parseTrigger({}, ["deploy"]));
  assert.throws(() => parseTrigger({ hook: "deploy", payload: [1] }, ["deploy"]));
  assert.throws(() => parseTrigger({ hook: "deploy", payload: { s: "x".repeat(70_000) } }, ["deploy"]));
});

test("panel renders setup prompt and state", () => {
  assert.match(renderPanel({ missing: ["Catch hooks"], hookErrors: [], hooks: [], eventHook: "", agentHooks: [], deliveries: [], zaps: null, zapsError: null }), /Not configured/);
  const md = renderPanel({
    missing: [], hookErrors: [], hooks: ["events", "deploy"], eventHook: "events", agentHooks: ["deploy"],
    deliveries: [{ at: "2026-01-01T10:20:00Z", hook: "events", event: "agent.finished", ok: true, by: "auto" }],
    zaps: [{ id: "1", title: "Notify", is_enabled: true }], zapsError: null,
  });
  assert.match(md, /\*\*events\*\* · agent events/);
  assert.match(md, /\*\*deploy\*\* · agents may trigger/);
  assert.match(md, /Notify/);
});
