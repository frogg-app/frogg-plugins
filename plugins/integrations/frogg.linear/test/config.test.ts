import { test } from "node:test";
import assert from "node:assert/strict";
import { missingConfig, parseConfig } from "../src/config.ts";
import { renderPanel } from "../src/panel.ts";

test("defaults are least-privilege", () => {
  const c = parseConfig({});
  assert.equal(c.agentCreateIssues, false);
  assert.equal(c.agentUpdateIssues, false);
  assert.equal(c.agentComments, true);
  assert.equal(c.pollMinutes, 10);
  assert.deepEqual(missingConfig(c), ["API key"]);
  assert.equal(parseConfig({ apiKey: " k ", pollMinutes: "0", defaultTeam: "eng" }).defaultTeam, "ENG");
  assert.equal(parseConfig({ pollMinutes: "0" }).pollMinutes, 0);
});

test("panel", () => {
  assert.match(renderPanel({ missing: ["API key"], viewer: null, keyOk: null, issues: [], lastError: null, lastRefreshAt: null }), /Not configured/);
  const md = renderPanel({
    missing: [], viewer: { name: "N", org: "O" }, keyOk: true, lastError: null, lastRefreshAt: "2026-01-01T10:20:00Z",
    issues: [{ id: "x", identifier: "ENG-1", title: "Fix *it*", url: "https://linear.app/o/issue/ENG-1", priority: 2, updatedAt: "", state: { name: "Todo", type: "unstarted" }, assignee: null, team: { key: "ENG" } }],
  });
  assert.match(md, /\[ENG-1\]\(https:\/\/linear.app\/o\/issue\/ENG-1\) Fix \\\*it\\\* — _Todo_ · High/);
});
