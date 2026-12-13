import { test } from "node:test";
import assert from "node:assert/strict";
import { agentAllowedHooks, isZapierHook, missingConfig, parseConfig, parseHooks } from "../src/config.ts";

const H = "https://hooks.zapier.com/hooks/catch/123456/abcdef/";

test("only Zapier catch hook URLs", () => {
  assert.ok(isZapierHook(H));
  assert.ok(!isZapierHook("http://hooks.zapier.com/hooks/catch/1/a/"));
  assert.ok(!isZapierHook("https://evil.example/hooks/catch/1/a/"));
  assert.ok(!isZapierHook("https://hooks.zapier.com.evil.example/hooks/catch/1/a/"));
  assert.ok(!isZapierHook("https://user@hooks.zapier.com/hooks/catch/1/a/"));
  assert.ok(!isZapierHook("not a url"));
});

test("parseHooks reads name=url lines and reports bad ones", () => {
  const r = parseHooks(`Deploy=${H}\nslack=https://hooks.zapier.com/hooks/catch/9/zz, bad=https://x.com/, =${H}, deploy=${H}`);
  assert.deepEqual([...r.hooks.keys()], ["deploy", "slack"]);
  assert.equal(r.errors.length, 3);
});

test("defaults", () => {
  const c = parseConfig({});
  assert.deepEqual(c.eventReasons, ["finished", "error"]);
  assert.equal(c.agentTriggers, false);
  assert.deepEqual(missingConfig(c), ["Catch hooks"]);
  assert.deepEqual(parseConfig({ eventReasons: "none" }).eventReasons, []);
});

test("event hook must exist", () => {
  assert.equal(missingConfig(parseConfig({ webhooks: `a=${H}`, eventHook: "b" })).length, 1);
  assert.deepEqual(missingConfig(parseConfig({ webhooks: `a=${H}`, eventHook: "A" })), []);
});

test("agent allow list is least privilege", () => {
  const webhooks = `a=${H}\nb=${H}`;
  assert.deepEqual(agentAllowedHooks(parseConfig({ webhooks, agentHooks: "a" })), []);
  assert.deepEqual(agentAllowedHooks(parseConfig({ webhooks, agentTriggers: true })), []);
  assert.deepEqual(agentAllowedHooks(parseConfig({ webhooks, agentTriggers: true, agentHooks: "a, zzz" })), ["a"]);
  assert.deepEqual(agentAllowedHooks(parseConfig({ webhooks, agentTriggers: true, agentHooks: "*" })), ["a", "b"]);
});
