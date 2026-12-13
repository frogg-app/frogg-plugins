import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolError, parseBuildLogsArgs, parseDeployArgs, parseDeploymentsArgs, parseIdArg } from "../src/tools.ts";

test("deployments args", () => {
  assert.deepEqual(parseDeploymentsArgs({}), { project: undefined, state: undefined, target: undefined, branch: undefined, limit: 20 });
  assert.equal(parseDeploymentsArgs({ state: "error" }).state, "ERROR");
  assert.throws(() => parseDeploymentsArgs({ state: "nope" }), ToolError);
  assert.throws(() => parseDeploymentsArgs({ target: "staging" }), ToolError);
  assert.throws(() => parseDeploymentsArgs({ limit: 500 }), ToolError);
});

test("id and build log args", () => {
  assert.throws(() => parseIdArg({}), ToolError);
  assert.deepEqual(parseBuildLogsArgs({ id: "dpl_1" }), { id: "dpl_1", lines: 200, errorsOnly: false });
  assert.throws(() => parseBuildLogsArgs({ id: "d", lines: 0 }), ToolError);
});

test("deploy policy gates", () => {
  const off = { agentDeploys: false, agentProductionDeploys: true };
  const preview = { agentDeploys: true, agentProductionDeploys: false };
  assert.throws(() => parseDeployArgs({}, off), /not allowed agent deploys/);
  assert.deepEqual(parseDeployArgs({ path: "web" }, preview), { path: "web", production: false });
  assert.throws(() => parseDeployArgs({ production: true }, preview), /production/);
  assert.equal(parseDeployArgs({ production: true }, { agentDeploys: true, agentProductionDeploys: true }).production, true);
});
