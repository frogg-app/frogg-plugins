import { test } from "node:test";
import assert from "node:assert/strict";
import { deployPolicy, parseDeploy, parseId, parseLimit, parseSite } from "../src/tools.ts";

test("site falls back to default", () => {
  assert.equal(parseSite({ site: "a" }, "d"), "a");
  assert.equal(parseSite({}, "d"), "d");
  assert.throws(() => parseSite({}, ""));
});

test("deploy args", () => {
  assert.deepEqual(parseDeploy({ alias: "Feat-1" }), { site: undefined, path: undefined, alias: "feat-1", title: undefined, production: false });
  assert.equal(parseDeploy({ production: true }).production, true);
  assert.throws(() => parseDeploy({ alias: "bad alias" }));
  assert.throws(() => parseDeploy({ alias: "-x" }));
  assert.throws(() => parseDeploy({ production: true, alias: "x" }));
  assert.throws(() => parseDeploy({ site: 3 }));
});

test("deploy policy: drafts need agentDeploys, production needs both", () => {
  assert.match(deployPolicy({ production: false }, { agentDeploys: false, agentProductionDeploys: true })!, /Let agents deploy/);
  assert.equal(deployPolicy({ production: false }, { agentDeploys: true, agentProductionDeploys: false }), null);
  assert.match(deployPolicy({ production: true }, { agentDeploys: true, agentProductionDeploys: false })!, /production/);
  assert.equal(deployPolicy({ production: true }, { agentDeploys: true, agentProductionDeploys: true }), null);
});

test("limit and id", () => {
  assert.equal(parseLimit({}), 10);
  assert.throws(() => parseLimit({ limit: 51 }));
  assert.equal(parseId({ id: "5f1e2d3c4b5a" }), "5f1e2d3c4b5a");
  assert.throws(() => parseId({ id: "../x" }));
  assert.throws(() => parseId({}));
});
