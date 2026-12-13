import { test } from "node:test";
import assert from "node:assert/strict";
import { isUnderRoots, parseAppend, parseComment, parseCreatePage, parseQueryDatabase, parseSearch, parseUpdateProperties } from "../src/tools.ts";

const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";

test("search validates", () => {
  assert.deepEqual(parseSearch({}), { query: "", type: undefined, limit: 20 });
  assert.throws(() => parseSearch({ type: "block" }));
  assert.throws(() => parseSearch({ limit: 500 }));
});

test("query_database falls back to the Tasks database", () => {
  assert.equal(parseQueryDatabase({}, A).database, A);
  assert.throws(() => parseQueryDatabase({}, ""), /database is required/);
  assert.throws(() => parseQueryDatabase({ database: A, sorts: {} }, ""));
});

test("create_page targets", () => {
  assert.deepEqual(parseCreatePage({ title: "x" }, A), { page: A, title: "x", markdown: undefined, properties: undefined });
  assert.equal(parseCreatePage({ database: B, properties: { Status: "Todo" } }, "").database, B);
  assert.throws(() => parseCreatePage({ title: "x" }, ""), /parent is required/);
  assert.throws(() => parseCreatePage({ parent: A, database: B, title: "x" }, ""));
  assert.throws(() => parseCreatePage({ parent: A }, ""), /title/);
  assert.throws(() => parseCreatePage({ parent: "not-an-id", title: "x" }, ""));
});

test("write args validate", () => {
  assert.throws(() => parseAppend({ page: A, markdown: " " }));
  assert.throws(() => parseAppend({ page: A, markdown: "x".repeat(50_001) }));
  assert.throws(() => parseUpdateProperties({ page: A, properties: {} }));
  assert.throws(() => parseComment({ page: A, text: "x".repeat(2001) }));
  assert.equal(parseComment({ page: A, text: "hi" }).text, "hi");
});

test("isUnderRoots walks parents", async () => {
  const tree: Record<string, any> = {
    [C]: { parent: { type: "block_id", block_id: B } },
    [B]: { parent: { type: "page_id", page_id: A } },
    [A]: { parent: { type: "workspace", workspace: true } },
  };
  const lookup = async (_k: string, id: string) => tree[id];
  assert.equal(await isUnderRoots(["page", C], [A], lookup), true);
  assert.equal(await isUnderRoots(["page", A], [B], lookup), false);
  assert.equal(await isUnderRoots(["page", C], [], lookup), true);
});
