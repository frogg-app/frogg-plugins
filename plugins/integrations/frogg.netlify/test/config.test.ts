import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { missingConfig, parseConfig, resolveInside } from "../src/config.ts";

test("defaults and coercion", () => {
  const c = parseConfig({ apiToken: " t ", pollMinutes: "15", defaultSite: "My-Site" });
  assert.equal(c.apiToken, "t");
  assert.equal(c.pollMinutes, 15);
  assert.equal(c.publishDir, "dist");
  assert.equal(c.agentDeploys, false);
  assert.equal(c.agentProductionDeploys, false);
  assert.deepEqual(c.watchSites, ["my-site"]);
  assert.deepEqual(parseConfig({ watchSites: "a, B", defaultSite: "x" }).watchSites, ["a", "b"]);
  assert.equal(parseConfig({ pollMinutes: -1 }).pollMinutes, 5);
});

test("missing config", () => {
  assert.deepEqual(missingConfig(parseConfig({})), ["Personal access token"]);
  assert.deepEqual(missingConfig(parseConfig({ apiToken: "x" })), []);
});

test("resolveInside refuses escapes", () => {
  assert.equal(resolveInside("/w", "dist", path.join), "/w/dist");
  assert.throws(() => resolveInside("/w", "../x", path.join));
  assert.throws(() => resolveInside("/w", "/etc", path.join));
});
