import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { missingConfig, parseConfig, resolveInside, splitCommand } from "../src/config.ts";

test("defaults are least-privilege", () => {
  const c = parseConfig({});
  assert.equal(c.agentDeploys, false);
  assert.equal(c.agentProductionDeploys, false);
  assert.equal(c.alertOnFailure, true);
  assert.equal(c.pollMinutes, 5);
  assert.deepEqual(c.vercelCommand, ["npx", "--yes", "vercel@latest"]);
  assert.deepEqual(missingConfig(c), ["Access token"]);
});

test("parses set values", () => {
  const c = parseConfig({ token: " t ", teamId: "team_1", pollMinutes: "15", agentDeploys: true, vercelCommand: '"/opt/my vercel"' });
  assert.equal(c.token, "t");
  assert.equal(c.pollMinutes, 15);
  assert.ok(c.agentDeploys);
  assert.deepEqual(c.vercelCommand, ["/opt/my vercel"]);
  assert.deepEqual(missingConfig(c), []);
  assert.equal(parseConfig({ pollMinutes: "-3" }).pollMinutes, 5);
});

test("splitCommand and resolveInside", () => {
  assert.deepEqual(splitCommand('a "b c" d'), ["a", "b c", "d"]);
  assert.equal(resolveInside("/w", undefined, path.join), "/w");
  assert.equal(resolveInside("/w", "./apps/web", path.join), "/w/apps/web");
  assert.throws(() => resolveInside("/w", "../x", path.join));
  assert.throws(() => resolveInside("/w", "/etc", path.join));
});
