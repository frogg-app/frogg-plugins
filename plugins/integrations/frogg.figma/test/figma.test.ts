import { test } from "node:test";
import assert from "node:assert/strict";
import type { PluginContext } from "@frogg/plugin-api";
import { registerTools } from "../src/daemon.ts";
import { FigmaClient, checkFile, commentText, inspect, parseConfig, parseFileRef } from "../src/figma.ts";

test("parseFileRef handles keys and URLs with node ids", () => {
  assert.deepEqual(parseFileRef("https://www.figma.com/design/AbC123xyz0/App?node-id=12-34&t=x"), { fileKey: "AbC123xyz0", nodeId: "12:34" });
  assert.deepEqual(parseFileRef("AbC123xyz0"), { fileKey: "AbC123xyz0", nodeId: null });
  assert.throws(() => parseFileRef("https://example.com"));
});

test("allowlist and token gate", () => {
  const c = parseConfig({ accessToken: "t", allowedFiles: "https://figma.com/file/AAAAAAAAAA/x, BBBBBBBBBB" });
  assert.deepEqual(c.allowedFiles, ["AAAAAAAAAA", "BBBBBBBBBB"]);
  checkFile(c, "AAAAAAAAAA");
  assert.throws(() => checkFile(c, "CCCCCCCCCC"), /not in this host/);
  assert.throws(() => checkFile(parseConfig({}), "AAAAAAAAAA"), /access token/);
});

test("inspect keeps implementation props and trims depth", () => {
  const n = {
    id: "1:1", name: "Card", type: "FRAME", cornerRadius: 8, pluginData: { x: 1 },
    children: [{ id: "1:2", name: "T", type: "TEXT", characters: "Hi", children: [{ id: "1:3", name: "x", type: "X" }] }],
  };
  const out = inspect(n, 1) as Record<string, unknown>;
  assert.equal(out.cornerRadius, 8);
  assert.equal(out.pluginData, undefined);
  const child = (out.children as Record<string, unknown>[])[0]!;
  assert.equal(child.characters, "Hi");
  assert.equal(child.childCount, 1);
});

test("commentText links http images only", () => {
  assert.equal(commentText(" ok ", "https://x/y.png"), "ok\n\nScreenshot: https://x/y.png");
  assert.throws(() => commentText("ok", "file:///tmp/a.png"));
});

function harness(settings: Record<string, unknown>, routes: Record<string, unknown | ((init?: RequestInit) => Response)>) {
  const handlers: Record<string, (p: unknown) => Promise<unknown>> = {};
  const calls: { url: string; init?: RequestInit }[] = [];
  const ctx = { rpc: { handle: (m: string, h: (p: unknown) => Promise<unknown>) => ((handlers[m] = h), { dispose() {} }) } } as unknown as PluginContext;
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((r) => url.includes(r));
    if (!key) return new Response(JSON.stringify({ err: "nope" }), { status: 404 });
    const r = routes[key];
    return typeof r === "function" ? (r as (i?: RequestInit) => Response)(init) : new Response(JSON.stringify(r));
  };
  const config = parseConfig(settings);
  registerTools(ctx, new FigmaClient(() => config.accessToken, fetchImpl), () => config);
  return { handlers, calls };
}

test("figma_tokens falls back when variables are refused", async () => {
  const { handlers } = harness({ accessToken: "t" }, {
    "/styles": { meta: { styles: [{ key: "k", name: "Brand/Primary", style_type: "FILL", node_id: "1:9", description: "" }] } },
    "/variables/local": () => new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 }),
  });
  const out = (await handlers["tool.figma_tokens"]!({ file: "AAAAAAAAAA" })) as { styles: unknown[]; variablesNote?: string };
  assert.equal(out.styles.length, 1);
  assert.match(out.variablesNote!, /Enterprise/);
});

test("figma_export uses the URL's node id and sends the token header", async () => {
  const { handlers, calls } = harness({ accessToken: "secret" }, { "/images/": { images: { "1:2": "https://s3/x.png" } } });
  const out = (await handlers["tool.figma_export"]!({ file: "https://figma.com/design/AAAAAAAAAA/x?node-id=1-2" })) as { images: Record<string, string> };
  assert.equal(out.images["1:2"], "https://s3/x.png");
  assert.match(calls[0]!.url, /ids=1%3A2&format=png&scale=2/);
  assert.equal((calls[0]!.init!.headers as Record<string, string>)["x-figma-token"], "secret");
});

test("figma_comment pins to a node and respects the off switch", async () => {
  const on = harness({ accessToken: "t" }, { "/comments": { id: "c1" } });
  await on.handlers["tool.figma_comment"]!({ file: "AAAAAAAAAA", message: "Built", nodeId: "1:2", imageUrl: "https://x/s.png" });
  const body = JSON.parse(String(on.calls[0]!.init!.body));
  assert.equal(body.client_meta.node_id, "1:2");
  assert.match(body.message, /Screenshot: https:\/\/x\/s.png/);
  const off = harness({ accessToken: "t", allowComments: false }, {});
  await assert.rejects(off.handlers["tool.figma_comment"]!({ file: "AAAAAAAAAA", message: "x" }), /turned off/);
});
