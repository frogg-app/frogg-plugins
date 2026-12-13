import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIssueId, parseIssueUpdate, parseIssuesList } from "../src/tools.ts";

test("issues list defaults and validation", () => {
  assert.deepEqual(parseIssuesList({}), { project: undefined, query: undefined, environment: undefined, statsPeriod: "14d", sort: "date", limit: 25 });
  assert.throws(() => parseIssuesList({ period: "2y" }));
  assert.throws(() => parseIssuesList({ limit: 500 }));
});

test("issue id forms", () => {
  assert.equal(parseIssueId({ issue: "123" }), "123");
  assert.equal(parseIssueId({ issue: "WEB-1A" }), "WEB-1A");
  assert.equal(parseIssueId({ issue: "https://acme.sentry.io/issues/987/?project=1" }), "987");
  assert.throws(() => parseIssueId({}));
  assert.throws(() => parseIssueId({ issue: "../x" }));
});

test("issue update", () => {
  assert.deepEqual(parseIssueUpdate({ issue: "1", action: "resolve_next_release" }).update, { inNextRelease: true });
  assert.deepEqual(parseIssueUpdate({ issue: "1", assignTo: "" }).update, { assignedTo: "" });
  assert.throws(() => parseIssueUpdate({ issue: "1" }), /Give action/);
  assert.throws(() => parseIssueUpdate({ issue: "1", action: "delete" }));
});
