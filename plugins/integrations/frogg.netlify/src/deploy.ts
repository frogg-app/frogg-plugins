// File-digest deploys: hash every file, create the deploy, upload only the files Netlify lacks.
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { NetlifyError, type Deploy, type NetlifyApi } from "./api.ts";

export const MAX_FILES = 20_000;
export const MAX_BYTES = 500 * 1024 * 1024;

export interface FileEntry { path: string; abs: string; sha1: string }

/** Lists regular files under `dir` as `/rel/path`. Skips dotfiles/dot-dirs (except .well-known) and symlinks. */
export async function collectFiles(dir: string): Promise<FileEntry[]> {
  const st = await stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw new NetlifyError(`Not a directory: ${dir}. Build first, or pass the built directory as path.`);
  const out: FileEntry[] = [];
  let bytes = 0;
  async function walk(abs: string, rel: string) {
    for (const e of await readdir(abs, { withFileTypes: true })) {
      if (e.name.startsWith(".") && e.name !== ".well-known") continue;
      if (e.name === "node_modules") continue;
      const a = path.join(abs, e.name);
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(a, r);
      else if (e.isFile()) {
        const data = await readFile(a);
        bytes += data.length;
        if (out.length >= MAX_FILES || bytes > MAX_BYTES) throw new NetlifyError(`Directory too large to deploy (over ${MAX_FILES} files or ${MAX_BYTES >> 20} MB)`);
        out.push({ path: r, abs: a, sha1: createHash("sha1").update(data).digest("hex") });
      }
    }
  }
  await walk(dir, "");
  if (!out.length) throw new NetlifyError(`Nothing to deploy in ${dir}`);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export interface DeployOptions { draft: boolean; alias?: string; title?: string }

/** Creates the deploy and uploads required files. Returns the deploy after the uploads. */
export async function deployDir(
  api: NetlifyApi,
  siteId: string,
  files: FileEntry[],
  o: DeployOptions,
  read: (abs: string) => Promise<Uint8Array> = (a) => readFile(a),
  concurrency = 6,
): Promise<{ deploy: Deploy; uploaded: number; total: number }> {
  const digest: Record<string, string> = {};
  for (const f of files) digest[f.path] = f.sha1;
  const deploy = await api.createDeploy(siteId, { files: digest, draft: o.draft, branch: o.alias, title: o.title });
  const required = new Set(deploy.required ?? []);
  // One upload per required hash; Netlify dedupes identical content.
  const seen = new Set<string>();
  const todo = files.filter((f) => required.has(f.sha1) && !seen.has(f.sha1) && seen.add(f.sha1));
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const f = todo[i++]!;
      const data = await read(f.abs);
      for (let attempt = 0; ; attempt++) {
        try { await api.uploadFile(deploy.id, f.path, data); break; }
        catch (err) {
          const status = err instanceof NetlifyError ? err.status : undefined;
          if (attempt >= 2 || (status !== undefined && status < 500 && status !== 429)) throw err;
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return { deploy, uploaded: todo.length, total: files.length };
}

/** Polls a deploy until it is ready, errored or the attempts run out. */
export async function waitForDeploy(api: NetlifyApi, id: string, attempts = 30, delayMs = 2000): Promise<Deploy> {
  let d = await api.deploy(id);
  for (let n = 0; n < attempts && !["ready", "error", "rejected"].includes(d.state); n++) {
    await new Promise((r) => setTimeout(r, delayMs));
    d = await api.deploy(id);
  }
  return d;
}
