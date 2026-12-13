import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { collectFiles, deployDir, waitForDeploy } from "../src/deploy.ts";
import { NetlifyApi } from "../src/api.ts";

async function site() {
  const d = await mkdtemp(path.join(tmpdir(), "nl-"));
  await mkdir(path.join(d, "assets"));
  await mkdir(path.join(d, ".git"));
  await mkdir(path.join(d, ".well-known"));
  await writeFile(path.join(d, "index.html"), "hi");
  await writeFile(path.join(d, "copy.html"), "hi");
  await writeFile(path.join(d, "assets", "app.js"), "js");
  await writeFile(path.join(d, ".env"), "SECRET=1");
  await writeFile(path.join(d, ".git", "HEAD"), "x");
  await writeFile(path.join(d, ".well-known", "security.txt"), "s");
  await symlink("/etc/passwd", path.join(d, "passwd"));
  return d;
}

test("collectFiles skips dotfiles and symlinks, keeps .well-known", async () => {
  const files = await collectFiles(await site());
  assert.deepEqual(files.map((f) => f.path), ["/.well-known/security.txt", "/assets/app.js", "/copy.html", "/index.html"]);
  assert.equal(files.find((f) => f.path === "/index.html")!.sha1, "c22b5f9178342609428d6f51b2c5af4c0bde6a42");
});

test("collectFiles rejects a missing directory", async () => {
  await assert.rejects(collectFiles("/nonexistent/dist"), /Build first/);
});

test("deployDir uploads only required hashes, once each", async () => {
  const dir = await site();
  const files = await collectFiles(dir);
  const hi = files.find((f) => f.path === "/index.html")!.sha1;
  const puts: string[] = [];
  let created: { draft?: boolean; branch?: string; files?: Record<string, string> } = {};
  let flaky = 1;
  const api = new NetlifyApi({
    token: () => "t",
    fetch: async (url, init) => {
      if (init?.method === "POST") {
        created = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ id: "d1", site_id: "s1", state: "uploading", required: [hi] }));
      }
      if (init?.method === "PUT") {
        if (flaky-- > 0) return new Response("busy", { status: 503 });
        puts.push(url.split("/files")[1]!);
        return new Response("{}");
      }
      return new Response("{}", { status: 404 });
    },
  });
  const r = await deployDir(api, "s1", files, { draft: true, alias: "feat" });
  assert.equal(created.draft, true);
  assert.equal(created.branch, "feat");
  assert.equal(Object.keys(created.files!).length, 4);
  assert.equal(r.uploaded, 1);
  assert.equal(puts.length, 1);
  assert.ok(puts[0] === "/copy.html" || puts[0] === "/index.html");
});

test("waitForDeploy stops on ready", async () => {
  let n = 0;
  const api = new NetlifyApi({ token: () => "t", fetch: async () => new Response(JSON.stringify({ id: "d", state: ++n >= 3 ? "ready" : "processing" })) });
  assert.equal((await waitForDeploy(api, "d", 10, 1)).state, "ready");
  assert.equal(n, 3);
});
