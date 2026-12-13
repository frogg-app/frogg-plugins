import { test } from "node:test";
import assert from "node:assert/strict";
import { detail, issueKey, myIssuesJql, parseComment, parseCreate, parseIssue, parseSearch, parseTransition } from "../src/tools.ts";

test("issue keys", () => {
  assert.equal(issueKey("abc-12"), "ABC-12");
  assert.throws(() => issueKey("12"));
  assert.throws(() => issueKey(undefined));
});

test("search and issue args", () => {
  assert.deepEqual(parseSearch({ jql: "project = A" }), { jql: "project = A", limit: 20 });
  assert.throws(() => parseSearch({ jql: "x", limit: 500 }));
  assert.throws(() => parseSearch({}));
  assert.equal(parseIssue({ key: "A1-2" }).comments, 10);
});

test("comment and transition args", () => {
  assert.throws(() => parseComment({ key: "A-1", body: "  " }));
  assert.deepEqual(parseTransition({ key: "ab-1", to: "Done" }), { key: "AB-1", to: "Done", comment: undefined });
});

test("create args use defaults", () => {
  const d = { project: "ABC", type: "Task" };
  assert.deepEqual(parseCreate({ summary: "Fix it" }, d), { summary: "Fix it", project: "ABC", type: "Task", description: undefined, parent: undefined, labels: undefined });
  assert.throws(() => parseCreate({ summary: "x" }, { project: "", type: "Task" }));
  assert.throws(() => parseCreate({ summary: "a\nb" }, d));
  assert.throws(() => parseCreate({ summary: "x", labels: ["has space"] }, d));
  assert.equal(parseCreate({ summary: "x", parent: "abc-9" }, d).parent, "ABC-9");
});

test("my issues JQL quotes the project", () => {
  assert.equal(myIssuesJql(""), "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC");
  assert.match(myIssuesJql('A"B'), /project = "A\\"B"/);
});

test("detail flattens an issue", () => {
  const d = detail(
    { id: "1", key: "A-1", fields: { summary: "S", status: { name: "To Do" }, description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "desc" }] }] },
      issuelinks: [{ type: { outward: "blocks", inward: "is blocked by" }, inwardIssue: { key: "A-2" } }] } },
    [{ id: "c", created: "t", author: { accountId: "u", displayName: "U" }, body: { type: "doc", content: [] } }],
    [{ id: "31", name: "Done", to: { name: "Done" } }],
    "https://x.atlassian.net",
  );
  assert.equal(d.url, "https://x.atlassian.net/browse/A-1");
  assert.equal(d.description, "desc");
  assert.deepEqual(d.links, [{ relation: "is blocked by", key: "A-2", summary: null }]);
  assert.deepEqual(d.transitions, [{ id: "31", name: "Done", to: "Done" }]);
});
