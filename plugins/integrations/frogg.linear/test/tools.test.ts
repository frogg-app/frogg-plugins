import { test } from "node:test";
import assert from "node:assert/strict";
import { issueFilter, issueFromBranch, parseComment, parseCreate, parseIssueId, parseSearch, parseUpdate } from "../src/tools.ts";

test("issue ids", () => {
  assert.equal(parseIssueId({ id: "eng-12" }), "ENG-12");
  assert.throws(() => parseIssueId({ id: "nope" }));
  assert.throws(() => parseIssueId({}));
});

test("search args and filter", () => {
  const a = parseSearch({ team: "eng", state: "started", mine: true });
  assert.equal(a.limit, 20);
  assert.deepEqual(issueFilter(a, "u1"), { team: { key: { eq: "ENG" } }, state: { type: { eq: "started" } }, assignee: { id: { eq: "u1" } } });
  assert.deepEqual(issueFilter(parseSearch({ state: "In Review" })).state, { name: { eqIgnoreCase: "In Review" } });
  assert.deepEqual(issueFilter(parseSearch({})).state, { type: { nin: ["completed", "canceled"] } });
  assert.throws(() => parseSearch({ limit: 100 }));
  assert.throws(() => parseSearch({ mine: "yes" }));
});

test("create / comment / update validate", () => {
  assert.equal(parseCreate({ title: " x " }).title, "x");
  assert.throws(() => parseCreate({}));
  assert.throws(() => parseCreate({ title: "x", priority: 9 }));
  assert.deepEqual(parseComment({ id: "A-1", body: "hi" }), { id: "A-1", body: "hi" });
  assert.throws(() => parseComment({ id: "A-1" }));
  assert.equal(parseUpdate({ id: "A-1", state: "Done" }).state, "Done");
  assert.throws(() => parseUpdate({ id: "A-1" }));
});

test("issue from branch", () => {
  assert.equal(issueFromBranch("frogg/eng-123-fix-login", ["ENG"]), "ENG-123");
  assert.equal(issueFromBranch("feature/ENG-7", []), "ENG-7");
  assert.equal(issueFromBranch("node-20-upgrade", ["ENG"]), null);
  assert.equal(issueFromBranch("main", ["ENG"]), null);
});
