import { test } from "node:test";
import assert from "node:assert/strict";
import { missingConfig, parseConfig, splitChannels } from "../src/config.ts";

test("defaults", () => {
  const c = parseConfig({});
  assert.equal(c.notifyOn, "all");
  assert.equal(c.agentPosting, false);
  assert.equal(c.includeMessage, true);
  assert.deepEqual(c.agentChannels, []);
});

test("channels normalised", () => {
  assert.deepEqual(splitChannels("#Dev, C012ABCD  ops"), ["dev", "C012ABCD", "ops"]);
  assert.equal(parseConfig({ notifyChannel: " #Builds " }).notifyChannel, "builds");
});

test("missing token / wrong token type", () => {
  assert.deepEqual(missingConfig(parseConfig({})), ["Bot token"]);
  assert.equal(missingConfig(parseConfig({ botToken: "xoxp-1" })).length, 1);
  assert.deepEqual(missingConfig(parseConfig({ botToken: "xoxb-1" })), []);
});
