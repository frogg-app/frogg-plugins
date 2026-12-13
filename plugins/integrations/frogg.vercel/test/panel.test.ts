import { test } from "node:test";
import assert from "node:assert/strict";
import type { Deployment } from "../src/api.ts";
import { newFailures, renderPanel } from "../src/panel.ts";

const d = (uid: string, readyState: string): Deployment => ({ uid, name: "site", url: `${uid}.vercel.app`, readyState, created: 0, target: "production" });

test("newFailures seeds silently, then reports once", () => {
  const seen = new Set<string>();
  assert.deepEqual(newFailures([d("a", "ERROR")], seen, true), []);
  assert.deepEqual(newFailures([d("a", "ERROR"), d("b", "READY")], seen, false), []);
  assert.deepEqual(newFailures([d("c", "ERROR"), d("a", "ERROR")], seen, false).map((x) => x.uid), ["c"]);
});

test("panel", () => {
  const base = { tokenOk: null, account: null, deploys: [], alerts: [], lastError: null, lastRefreshAt: null };
  assert.match(renderPanel({ ...base, missing: ["Access token"], deployments: [] }), /Not configured/);
  const md = renderPanel({ ...base, missing: [], deployments: [d("a", "ERROR")], lastError: "boom" });
  assert.match(md, /✗ \*\*site\*\* production/);
  assert.match(md, /boom/);
});
