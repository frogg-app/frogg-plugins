import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeploy, parseDnsWrite, parseTunnelOpen, parseZoneArg } from "../src/tools.ts";

test("tunnel_open needs exactly one target", () => {
  assert.deepEqual(parseTunnelOpen({ port: 3000 }), { port: 3000, path: undefined, subdomain: undefined });
  assert.throws(() => parseTunnelOpen({}));
  assert.throws(() => parseTunnelOpen({ port: 1, path: "x" }));
  assert.throws(() => parseTunnelOpen({ port: 70000 }));
});

test("deploy validates", () => {
  assert.equal(parseDeploy({ kind: "worker" }).kind, "worker");
  assert.throws(() => parseDeploy({ kind: "x" }));
  assert.throws(() => parseDeploy({ kind: "pages", project: "Bad Name" }));
  assert.throws(() => parseDeploy({ kind: "pages", branch: "a;b" }));
});

test("dns_write validates", () => {
  assert.equal(parseDnsWrite({ zone: "a.com", action: "create", type: "a", name: "x", content: "1.1.1.1" }).record.type, "A");
  assert.throws(() => parseDnsWrite({ zone: "a.com", action: "create", type: "A" }));
  assert.throws(() => parseDnsWrite({ zone: "a.com", action: "delete" }));
  assert.throws(() => parseDnsWrite({ zone: "a.com", action: "create", type: "BOGUS", name: "x", content: "y" }));
});

test("zone arg hours bounds", () => {
  assert.equal(parseZoneArg({}).hours, 24);
  assert.throws(() => parseZoneArg({ hours: 100 }));
});
