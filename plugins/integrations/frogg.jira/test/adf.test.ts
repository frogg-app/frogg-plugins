import { test } from "node:test";
import assert from "node:assert/strict";
import { plain, textToAdf } from "../src/adf.ts";

test("text round-trips through ADF", () => {
  const doc = textToAdf("Hello\nworld\n\nSecond para");
  assert.equal(doc.version, 1);
  assert.equal(doc.content.length, 2);
  assert.equal(doc.content[0]!.content![1]!.type, "hardBreak");
  assert.equal(plain(doc), "Hello\nworld\n\nSecond para");
});

test("ADF lists, code and mentions", () => {
  const doc = {
    type: "doc",
    content: [
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] },
      { type: "codeBlock", content: [{ type: "text", text: "x()" }] },
      { type: "paragraph", content: [{ type: "mention", attrs: { text: "@Sam" } }] },
    ],
  };
  assert.equal(plain(doc), "- one\n```\nx()\n```\n\n@Sam");
  assert.equal(plain(null), "");
});
