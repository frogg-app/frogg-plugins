import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { safeJoin, serveStatic } from "../src/static.ts";

test("safeJoin blocks traversal and dotfiles", () => {
  assert.equal(safeJoin("/r", "/a/b.html"), "/r/a/b.html");
  assert.equal(safeJoin("/r", "/../etc/passwd"), null);
  assert.equal(safeJoin("/r", "/%2e%2e/x"), null);
  assert.equal(safeJoin("/r", "/.env"), null);
});

test("serves index.html and 404s", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cf-static-"));
  await writeFile(path.join(dir, "index.html"), "<h1>hi</h1>");
  await writeFile(path.join(dir, ".env"), "SECRET=1");
  const s = await serveStatic(dir);
  try {
    const r = await fetch(`http://127.0.0.1:${s.port}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type")!, /text\/html/);
    assert.equal(await r.text(), "<h1>hi</h1>");
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/.env`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/missing`)).status, 404);
  } finally {
    s.close();
  }
});
