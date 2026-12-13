import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { parseDeployUrl, runVercel, vercelArgs } from "../src/deploy.ts";

test("parseDeployUrl prefers vercel.app", () => {
  const out = "Inspect: https://vercel.com/acme/site/AbC123 [2s]\nProduction: https://site-abc-acme.vercel.app [20s]\n";
  assert.equal(parseDeployUrl(out), "https://site-abc-acme.vercel.app");
  assert.equal(parseDeployUrl("https://example.com."), "https://example.com");
  assert.equal(parseDeployUrl("nothing"), null);
});

test("vercelArgs", () => {
  assert.deepEqual(vercelArgs({ production: false, teamId: "" }), ["deploy", "--yes"]);
  assert.deepEqual(vercelArgs({ production: true, teamId: "acme" }), ["deploy", "--yes", "--prod", "--scope", "acme"]);
});

function child(stdout: string, stderr: string, code: number) {
  const ch = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
  setImmediate(() => { ch.stderr.write(stderr); ch.stdout.write(stdout); setImmediate(() => ch.emit("exit", code)); });
  return ch;
}

test("runVercel passes token by env, not argv, and redacts it", async () => {
  let seen: { cmd: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string } | null = null;
  const r = await runVercel(
    (cmd, args, o) => { seen = { cmd, args, ...o }; return child("https://site-x.vercel.app\n", "token SECRET\n", 0) as never; },
    ["npx", "vercel"], ["deploy", "--yes"], { cwd: "/w", token: "SECRET" },
  );
  assert.equal(seen!.cmd, "npx");
  assert.deepEqual(seen!.args, ["vercel", "deploy", "--yes"]);
  assert.ok(!seen!.args.includes("SECRET"));
  assert.equal(seen!.env.VERCEL_TOKEN, "SECRET");
  assert.equal(seen!.cwd, "/w");
  assert.ok(r.ok);
  assert.equal(r.url, "https://site-x.vercel.app");
  assert.ok(!r.output.includes("SECRET"));
});

test("runVercel failure has no url", async () => {
  const r = await runVercel(() => child("", "Error: build failed\n", 1) as never, ["vercel"], [], { cwd: "/w", token: "t" });
  assert.equal(r.ok, false);
  assert.equal(r.url, null);
  assert.match(r.output, /build failed/);
});
