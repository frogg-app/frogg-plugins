import { test } from "node:test";
import assert from "node:assert/strict";
import { eventSummary, issueSummary } from "../src/format.ts";
import { renderPanel } from "../src/panel.ts";

const issue = {
  id: "42", shortId: "WEB-1A", title: "TypeError: x is undefined", permalink: "https://acme.sentry.io/issues/42/",
  level: "error", status: "unresolved", count: "17", userCount: 3, firstSeen: "2026-01-01T00:00:00Z", lastSeen: "2026-01-02T10:20:00Z",
  project: { id: "1", slug: "web" },
};

test("issue summary", () => {
  const s = issueSummary(issue);
  assert.equal(s.events, 17);
  assert.equal(s.project, "web");
  assert.equal(s.assignedTo, null);
});

test("event summary keeps in-app frames innermost first", () => {
  const e = eventSummary({
    eventID: "e1",
    entries: [
      { type: "exception", data: { values: [{ type: "TypeError", value: "x is undefined", stacktrace: { frames: [
        { filename: "node_modules/lib.js", lineNo: 1, inApp: false },
        { filename: "src/a.ts", function: "outer", lineNo: 10, inApp: true },
        { filename: "src/b.ts", function: "inner", lineNo: 5, inApp: true, context: [[4, "const y = 1;"], [5, "x.foo();"]] },
      ] } }] } },
      { type: "breadcrumbs", data: { values: Array.from({ length: 15 }, (_, i) => ({ timestamp: String(i), category: "nav", message: `m${i}` })) } },
      { type: "request", data: { method: "GET", url: "https://app/x" } },
    ],
    tags: [{ key: "browser", value: "Firefox" }],
  }) as any;
  const ex = e.exceptions[0];
  assert.deepEqual(ex.frames.map((f: any) => f.function), ["inner", "outer"]);
  assert.equal(ex.omittedFrames, 1);
  assert.match(ex.frames[0].context, />5 x\.foo\(\);/);
  assert.equal(e.breadcrumbs.length, 10);
  assert.equal(e.request.url, "https://app/x");
  assert.equal(e.tags.browser, "Firefox");
});

test("panel", () => {
  assert.match(renderPanel({ missing: ["Auth token"], org: "", baseUrl: "", tokenOk: null, issues: [], alerts: [], lastError: null, lastRefreshAt: null }), /Not configured/);
  const md = renderPanel({ missing: [], org: "acme", baseUrl: "https://sentry.io", tokenOk: true, issues: [issueSummary(issue)], alerts: [], lastError: null, lastRefreshAt: "2026-01-02T10:00:00Z" });
  assert.match(md, /WEB-1A/);
  assert.match(md, /17 events/);
});
