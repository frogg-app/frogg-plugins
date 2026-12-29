#!/usr/bin/env node
// Carries the versions already published into a new index, so hosts can go back to them. A build
// only packs the versions in the tree; without this each publish would drop the ones before.
//
// Usage: keep-versions.mjs <out dir> <base url>   (after `frogg plugins index build`, before signing)
//
// Reads the published indexes from <base url>, checks their signatures with PLUGIN_REPO_PUBLIC_KEY
// and each tarball's sha256, and adds what the new index lacks. Fails rather than lose versions:
// only a 404 (nothing published yet) counts as an empty index.
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [out, baseArg] = process.argv.slice(2);
const key = process.env.PLUGIN_REPO_PUBLIC_KEY;
if (!out || !baseArg || !key) {
  console.error("usage: PLUGIN_REPO_PUBLIC_KEY=<base64> keep-versions.mjs <out dir> <base url>");
  process.exit(2);
}
const base = baseArg.endsWith("/") ? baseArg : `${baseArg}/`;

async function get(url) {
  for (let left = 3; ; left--) {
    let why;
    try {
      // Pages caches for 10 minutes; a publish right after another needs the newest.
      const res = await fetch(`${url}?t=${Date.now()}`, { signal: AbortSignal.timeout(60_000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status === 404) return null;
      why = `HTTP ${res.status}`;
    } catch (e) {
      why = e.message;
    }
    if (left === 0) throw new Error(`${url}: ${why}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

const publicKey = createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(key, "base64")]),
  format: "der",
  type: "spki",
});

for (const name of ["index.json", "index.v2.json"]) {
  const file = path.join(out, name);
  const old = await get(base + name);
  if (!old) {
    console.log(`${name}: nothing published yet`);
    continue;
  }
  const sig = await get(`${base}${name}.sig`);
  if (!sig || !verify(null, old, publicKey, Buffer.from(sig.toString().trim(), "base64")))
    throw new Error(`the published ${name} is not signed with this repository's key`);
  const before = JSON.parse(old);
  if (!existsSync(file)) throw new Error(`${name} was published before, and this build has none`);
  const next = JSON.parse(readFileSync(file, "utf8"));
  for (const was of before.plugins) {
    // A plugin whose folder is gone was withdrawn on purpose.
    const now = next.plugins.find((p) => p.id === was.id);
    if (!now) continue;
    for (const v of was.versions) {
      const same = now.versions.find((n) => n.version === v.version);
      if (same) {
        if (same.sha256 !== v.sha256)
          console.warn(`::warning::${was.id} ${v.version} is published again with other contents`);
        continue;
      }
      const tarball = path.basename(new URL(v.tarball).pathname);
      const bytes = await get(new URL(tarball, base).href);
      if (!bytes) throw new Error(`${tarball} is listed but no longer there`);
      if (createHash("sha256").update(bytes).digest("hex") !== v.sha256)
        throw new Error(`${tarball} is not the file its index lists`);
      writeFileSync(path.join(out, tarball), bytes);
      now.versions.push(v);
      console.log(`${name}: kept ${was.id} ${v.version}`);
    }
  }
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}
