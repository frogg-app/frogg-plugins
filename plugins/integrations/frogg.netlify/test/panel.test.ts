import { test } from "node:test";
import assert from "node:assert/strict";
import { isFailed, renderPanel } from "../src/panel.ts";

const base = { tokenOk: null, local: [], alerts: [], lastError: null, lastRefreshAt: null };

test("unconfigured panel says what to set", () => {
  assert.match(renderPanel({ ...base, missing: ["Personal access token"], sites: [] }), /Personal access token/);
});

test("renders deploys with failure reason", () => {
  const md = renderPanel({
    ...base, missing: [],
    sites: [{ name: "blog", url: "https://blog.netlify.app", deploys: [
      { id: "1", site_id: "s", state: "error", context: "deploy-preview", branch: "feat", error_message: "Build script returned non-zero exit code: 2", created_at: "2026-01-01T10:00:00Z" },
      { id: "2", site_id: "s", state: "ready", context: "production", deploy_ssl_url: "https://x--blog.netlify.app", created_at: "2026-01-01T09:00:00Z" },
    ] }],
  });
  assert.match(md, /✗ deploy-preview `feat` error .*non-zero exit code/);
  assert.match(md, /✓ production ready \[preview\]\(https:\/\/x--blog\.netlify\.app\)/);
});

test("isFailed", () => {
  assert.equal(isFailed({ id: "1", site_id: "s", state: "error", created_at: "" }), true);
  assert.equal(isFailed({ id: "1", site_id: "s", state: "building", created_at: "" }), false);
});
