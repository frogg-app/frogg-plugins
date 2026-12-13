import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeMrkdwn, formatStatus, parsePost, parseRead, parseReact, resolveAllowed, shouldNotify, simplifyMessages } from "../src/tools.ts";

const known = [{ id: "C0000001", name: "dev" }, { id: "C0000002", name: "secret" }];

test("allowlist by name or id", () => {
  assert.equal(resolveAllowed("dev", ["dev"], known).id, "C0000001");
  assert.equal(resolveAllowed("C0000001", ["dev"], known).name, "dev");
  assert.equal(resolveAllowed("secret", ["C0000002"], known).id, "C0000002");
  assert.throws(() => resolveAllowed("secret", ["dev"], known), /not in the allowed/);
  assert.throws(() => resolveAllowed("dev", [], known), /not given agents/);
  assert.throws(() => resolveAllowed("nope", ["nope"], known), /not found/);
  assert.throws(() => resolveAllowed("C0000009", ["dev"], known), /not in the allowed/);
});

test("arg parsing", () => {
  assert.deepEqual(parseRead({ channel: "#Dev" }), { channel: "dev", threadTs: undefined, limit: 20 });
  assert.throws(() => parseRead({ channel: "dev", limit: 500 }));
  assert.throws(() => parseRead({ channel: "dev", thread_ts: "abc" }));
  assert.equal(parsePost({ channel: "dev", text: "hi", thread_ts: "1712345678.000100" }).threadTs, "1712345678.000100");
  assert.throws(() => parsePost({ channel: "dev", text: "x".repeat(4000) }));
  assert.throws(() => parsePost({ channel: "dev" }));
  assert.equal(parseReact({ channel: "dev", ts: "1712345678.1", emoji: ":eyes:" }).emoji, "eyes");
  assert.throws(() => parseReact({ channel: "dev", ts: "1712345678.1", emoji: "bad emoji" }));
});

test("escaping blocks mentions and links", () => {
  assert.equal(escapeMrkdwn("<!channel> & <http://x|y>"), "&lt;!channel&gt; &amp; &lt;http://x|y&gt;");
});

test("notify filter", () => {
  assert.equal(shouldNotify("finished", "all"), true);
  assert.equal(shouldNotify("finished", "problems"), false);
  assert.equal(shouldNotify("error", "problems"), true);
  assert.equal(shouldNotify("permission", "off"), false);
});

test("status message", () => {
  const s = formatStatus({ reason: "error", title: "Fix <bug>", branch: "fix/x", prUrl: "https://gh/pr/1", message: "line1\nline2" });
  assert.match(s, /^:x: Failed: \*Fix &lt;bug&gt;\*/);
  assert.match(s, /`fix\/x` · <https:\/\/gh\/pr\/1\|PR>/);
  assert.match(s, /\n> line1\n> line2$/);
});

test("messages sorted oldest first", () => {
  const m = simplifyMessages([{ ts: "2.0", text: "b", user: "U1" }, { ts: "1.0", text: "a", bot_id: "B1" }]);
  assert.deepEqual(m.map((x) => x.text), ["a", "b"]);
  assert.equal(m[0]!.user, "B1");
});
