import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAlert, formatBytes, summarizeWorkers, summarizeZone } from "../src/analytics.ts";
import { renderPanel } from "../src/panel.ts";

test("summarizeZone buckets statuses", () => {
  const s = summarizeZone("a.com", { viewer: { zones: [{ httpRequests1hGroups: [
    { sum: { requests: 100, bytes: 2048, threats: 1, responseStatusMap: [{ edgeResponseStatus: 200, requests: 80 }, { edgeResponseStatus: 404, requests: 15 }, { edgeResponseStatus: 502, requests: 5 }] } },
  ] }] } });
  assert.deepEqual(s, { zone: "a.com", requests: 100, status4xx: 15, status5xx: 5, bytes: 2048, threats: 1 });
});

test("summarizeWorkers aggregates by script", () => {
  const w = summarizeWorkers({ viewer: { accounts: [{ workersInvocationsAdaptive: [
    { sum: { requests: 5, errors: 1 }, dimensions: { scriptName: "a" } },
    { sum: { requests: 10, errors: 0 }, dimensions: { scriptName: "b" } },
    { sum: { requests: 5, errors: 2 }, dimensions: { scriptName: "a" } },
  ] }] } });
  assert.deepEqual(w, [{ script: "a", requests: 10, errors: 3 }, { script: "b", requests: 10, errors: 0 }]);
});

test("checkAlert thresholds", () => {
  assert.match(checkAlert({ name: "a.com", requests: 200, errors: 20 }, 5, 100)!, /10\.0%/);
  assert.equal(checkAlert({ name: "a.com", requests: 50, errors: 50 }, 5, 100), null);
  assert.equal(checkAlert({ name: "a.com", requests: 200, errors: 20 }, 0, 100), null);
  assert.equal(formatBytes(1536), "1.5 KB");
});

test("panel renders states", () => {
  assert.match(renderPanel({ missing: ["API token"], tokenOk: null, tunnels: [], deploys: [], zones: [], workers: [], alerts: [], lastError: null, lastRefreshAt: null }), /Not configured/);
  const md = renderPanel({ missing: [], tokenOk: true, tunnels: [{ id: "t1", mode: "quick", target: "http://localhost:3000", url: "https://x.trycloudflare.com", status: "up", owner: null, label: "x", startedAt: "" }], deploys: [], zones: [], workers: [], alerts: [{ at: "2026-01-01T10:00:00Z", message: "a.com: 9%" }], lastError: null, lastRefreshAt: null });
  assert.match(md, /x\.trycloudflare\.com/);
  assert.match(md, /a\.com: 9%/);
});
