import { test } from "node:test";
import assert from "node:assert/strict";
import { missingConfig, normalizeBaseUrl, parseConfig } from "../src/config.ts";

test("defaults", () => {
  const c = parseConfig({});
  assert.equal(c.baseUrl, "https://sentry.io");
  assert.equal(c.agentIssueWrites, false);
  assert.equal(c.alertPollMinutes, 15);
  assert.deepEqual(missingConfig(c), ["Auth token", "Organization slug"]);
});

test("parses values", () => {
  const c = parseConfig({ authToken: " t ", organization: "Acme", projects: "web, API", alertPollMinutes: "5", agentIssueWrites: true });
  assert.equal(c.authToken, "t");
  assert.equal(c.organization, "acme");
  assert.deepEqual(c.projects, ["web", "api"]);
  assert.equal(c.alertPollMinutes, 5);
  assert.equal(c.agentIssueWrites, true);
  assert.deepEqual(missingConfig(c), []);
});

test("base url normalisation", () => {
  assert.equal(normalizeBaseUrl("de.sentry.io/"), "https://de.sentry.io");
  assert.equal(normalizeBaseUrl("https://sentry.example.com/api/0/"), "https://sentry.example.com");
  assert.equal(normalizeBaseUrl("http://localhost:9000"), "http://localhost:9000");
  assert.throws(() => normalizeBaseUrl("http://sentry.example.com"), /https/);
  assert.equal(parseConfig({ baseUrl: "http://evil.example" }).baseUrl, "https://sentry.io");
});
