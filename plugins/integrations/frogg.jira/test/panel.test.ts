import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPanel } from "../src/panel.ts";

test("panel states", () => {
  assert.match(renderPanel({ missing: ["API token"], user: null, issues: [], lastError: null, lastRefreshAt: null }), /not set up/);
  const md = renderPanel({ missing: [], user: "Sam", issues: [{ key: "A-1", summary: "a|b", status: "To Do", url: "https://x/browse/A-1" }], lastError: null, lastRefreshAt: "2026-01-01T00:00:00Z" });
  assert.match(md, /\| \[A-1\]\(https:\/\/x\/browse\/A-1\) \| a\\\|b \| To Do \|/);
  assert.match(md, /\| Issue \| Summary \| Status \|\n\|---/);
});
