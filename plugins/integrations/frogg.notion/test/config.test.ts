import { test } from "node:test";
import assert from "node:assert/strict";
import { missingConfig, normalizeId, parseConfig } from "../src/config.ts";

const ID = "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d";

test("normalizeId accepts bare ids and URLs", () => {
  assert.equal(normalizeId("1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d"), ID);
  assert.equal(normalizeId(ID.toUpperCase()), ID);
  assert.equal(normalizeId("https://www.notion.so/team/Spec-1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d?pvs=4"), ID);
  assert.equal(normalizeId("https://www.notion.so/1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d?v=ffffffffffffffffffffffffffffffff"), ID);
  assert.equal(normalizeId("nope"), "");
  assert.equal(normalizeId(42), "");
});

test("parseConfig defaults and lists", () => {
  const c = parseConfig({ apiToken: " ntn_x ", allowedRoots: `${ID}, bogus` });
  assert.equal(c.apiToken, "ntn_x");
  assert.equal(c.agentWrites, false);
  assert.equal(c.agentComments, false);
  assert.deepEqual(c.allowedRoots, [ID]);
  assert.deepEqual(missingConfig(parseConfig({})), ["Integration token"]);
  assert.deepEqual(missingConfig(c), []);
});
