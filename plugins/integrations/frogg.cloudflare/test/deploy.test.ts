import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { parseDeployUrl, runWrangler, wranglerArgs } from "../src/deploy.ts";

test("parseDeployUrl prefers pages.dev / workers.dev", () => {
  const out = "See https://developers.cloudflare.com/x\n✨ Deployment complete! Take a peek over at https://abc123.site.pages.dev\n";
  assert.equal(parseDeployUrl(out), "https://abc123.site.pages.dev");
  assert.equal(parseDeployUrl("https://w.acct.workers.dev."), "https://w.acct.workers.dev");
});

test("wranglerArgs", () => {
  assert.deepEqual(wranglerArgs("worker", {}), ["deploy"]);
  assert.deepEqual(wranglerArgs("pages", { dir: "dist", project: "site", branch: "pr-1" }), ["pages", "deploy", "dist", "--project-name", "site", "--branch", "pr-1"]);
  assert.throws(() => wranglerArgs("pages", {}));
});

test("runWrangler passes token by env and redacts it", async () => {
  let seen: { cmd: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string } | null = null;
  const r = await runWrangler(
    (cmd, args, o) => {
      seen = { cmd, args, ...o };
      const ch = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
      setImmediate(() => { ch.stdout.write("using SECRET\nhttps://x.site.pages.dev\n"); setImmediate(() => ch.emit("exit", 0)); });
      return ch;
    },
    ["npx", "wrangler"], ["pages", "deploy", "dist"], { cwd: "/w", token: "SECRET", accountId: "acc" },
  );
  assert.equal(seen!.cmd, "npx");
  assert.deepEqual(seen!.args, ["wrangler", "pages", "deploy", "dist"]);
  assert.equal(seen!.env.CLOUDFLARE_API_TOKEN, "SECRET");
  assert.equal(seen!.env.CLOUDFLARE_ACCOUNT_ID, "acc");
  assert.ok(r.ok);
  assert.equal(r.url, "https://x.site.pages.dev");
  assert.ok(!r.output.includes("SECRET"));
});
