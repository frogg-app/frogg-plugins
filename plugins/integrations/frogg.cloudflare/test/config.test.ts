import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { missingConfig, parseConfig, resolveInside, splitCommand } from "../src/config.ts";

test("defaults and coercion", () => {
  const c = parseConfig({ apiToken: " t ", devServerPort: "5173", alertZones: "A.com, b.com", alert5xxPercent: 500 });
  assert.equal(c.apiToken, "t");
  assert.equal(c.devServerPort, 5173);
  assert.deepEqual(c.alertZones, ["a.com", "b.com"]);
  assert.equal(c.alert5xxPercent, 5);
  assert.equal(c.tunnelMode, "quick");
  assert.deepEqual(c.wranglerCommand, ["npx", "--yes", "wrangler@4"]);
  assert.equal(c.agentDeploys, false);
});

test("missing config", () => {
  assert.deepEqual(missingConfig(parseConfig({})), ["API token"]);
  assert.equal(missingConfig(parseConfig({ apiToken: "x", tunnelMode: "named" })).length, 1);
});

test("splitCommand groups quotes", () => {
  assert.deepEqual(splitCommand('"/opt/my node/node" wrangler.js'), ["/opt/my node/node", "wrangler.js"]);
});

test("resolveInside refuses escapes", () => {
  assert.equal(resolveInside("/w", "dist", path.join), "/w/dist");
  assert.equal(resolveInside("/w", "", path.join), "/w");
  assert.throws(() => resolveInside("/w", "../x", path.join));
  assert.throws(() => resolveInside("/w", "/etc", path.join));
});
