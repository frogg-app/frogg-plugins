// Minimal read-only static file server for previews, bound to 127.0.0.1 on an ephemeral port.
import { createServer, type Server } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css",
  ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".pdf": "application/pdf", ".wasm": "application/wasm", ".woff2": "font/woff2", ".mp4": "video/mp4",
};

/** Maps a URL path to a file under root, or null when it escapes or is a dotfile. */
export function safeJoin(root: string, urlPath: string): string | null {
  let p: string;
  try { p = decodeURIComponent(urlPath.split("?")[0]!); } catch { return null; }
  const parts = p.split("/").filter(Boolean);
  if (parts.some((s) => s === ".." || s.startsWith("."))) return null;
  const full = path.join(root, ...parts);
  return full === root || full.startsWith(root + path.sep) ? full : null;
}

export async function serveStatic(root: string): Promise<{ port: number; close: () => void }> {
  const abs = path.resolve(root);
  const server: Server = createServer(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end();
    let file = safeJoin(abs, req.url ?? "/");
    if (!file) return void res.writeHead(404).end("Not found");
    try {
      let s = await stat(file);
      if (s.isDirectory()) { file = path.join(file, "index.html"); s = await stat(file); }
      res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", "content-length": s.size });
      if (req.method === "HEAD") return void res.end();
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });
  await new Promise<void>((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  const addr = server.address();
  return { port: typeof addr === "object" && addr ? addr.port : 0, close: () => server.close() };
}
