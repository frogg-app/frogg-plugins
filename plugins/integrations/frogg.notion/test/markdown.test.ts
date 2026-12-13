import { test } from "node:test";
import assert from "node:assert/strict";
import { blocksToMarkdown, buildProperties, flattenProperties, markdownToBlocks } from "../src/markdown.ts";

const rt = (s: string) => [{ plain_text: s }];

test("blocks render to markdown with nesting", () => {
  const md = blocksToMarkdown([
    { type: "heading_1", heading_1: { rich_text: rt("Spec") } },
    { type: "numbered_list_item", numbered_list_item: { rich_text: rt("one") } },
    { type: "numbered_list_item", numbered_list_item: { rich_text: rt("two") }, children: [{ type: "to_do", to_do: { rich_text: rt("sub"), checked: true } }] },
    { type: "code", code: { rich_text: rt("x = 1"), language: "python" } },
    { type: "child_page", id: "abc", child_page: { title: "Notes" } },
  ]);
  assert.equal(md, "# Spec\n1. one\n2. two\n  - [x] sub\n```python\nx = 1\n```\n[page: Notes](notion:abc)");
});

test("markdown parses to blocks", () => {
  const b = markdownToBlocks("## Plan\n- [ ] a\n- b\n1. c\n> q\n---\n```ts\nlet x\n```\ntext");
  assert.deepEqual(b.map((x) => x.type), ["heading_2", "to_do", "bulleted_list_item", "numbered_list_item", "quote", "divider", "code", "paragraph"]);
  assert.equal(b[1]!.to_do.checked, false);
  assert.equal(b[6]!.code.language, "typescript");
  assert.equal(b[6]!.code.rich_text[0].text.content, "let x");
});

test("properties flatten and build from schema", () => {
  assert.deepEqual(flattenProperties({
    Name: { type: "title", title: rt("T") },
    Status: { type: "status", status: { name: "Done" } },
    Tags: { type: "multi_select", multi_select: [{ name: "a" }] },
    Due: { type: "date", date: { start: "2026-01-01", end: null } },
    ID: { type: "unique_id", unique_id: { prefix: "ENG", number: 7 } },
  }), { Name: "T", Status: "Done", Tags: ["a"], Due: "2026-01-01", ID: "ENG-7" });

  const schema = { Name: { type: "title" }, Status: { type: "status" }, Tags: { type: "multi_select" }, Est: { type: "number" }, Owner: { type: "people" } };
  assert.deepEqual(buildProperties(schema, { Status: "Done", Tags: "a, b", Est: "3" }), {
    Status: { status: { name: "Done" } },
    Tags: { multi_select: [{ name: "a" }, { name: "b" }] },
    Est: { number: 3 },
  });
  assert.throws(() => buildProperties(schema, { Nope: 1 }), /Unknown property/);
  assert.throws(() => buildProperties(schema, { Owner: "x" }), /can't be set/);
  assert.throws(() => buildProperties(schema, { Est: "abc" }), /number/);
});
