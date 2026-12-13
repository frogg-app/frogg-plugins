import { test } from "node:test";
import assert from "node:assert/strict";
import { apiBase, missingConfig, normalizeSite, parseConfig } from "../src/config.ts";

test("defaults and coercion", () => {
  const c = parseConfig({ siteUrl: "acme.atlassian.net/jira/", email: " a@b.c ", apiToken: "t", defaultProject: "abc", pollMinutes: "99999" });
  assert.equal(c.siteUrl, "https://acme.atlassian.net");
  assert.equal(c.email, "a@b.c");
  assert.equal(c.defaultProject, "ABC");
  assert.equal(c.defaultIssueType, "Task");
  assert.equal(c.pollMinutes, 10);
  assert.equal(c.agentWrites, false);
  assert.equal(c.agentCreate, false);
});

test("site must be https", () => {
  assert.equal(normalizeSite("http://acme.atlassian.net"), "");
  assert.equal(normalizeSite("not a url"), "");
});

test("missing config", () => {
  assert.equal(missingConfig(parseConfig({})).length, 3);
  assert.deepEqual(missingConfig(parseConfig({ siteUrl: "https://x.atlassian.net", email: "e", apiToken: "t" })), []);
});

test("scoped tokens go through the gateway", () => {
  const c = parseConfig({ siteUrl: "https://x.atlassian.net", cloudId: "abc-123" });
  assert.equal(apiBase(c), "https://api.atlassian.com/ex/jira/abc-123");
  assert.equal(apiBase(parseConfig({ siteUrl: "https://x.atlassian.net" })), "https://x.atlassian.net");
});
