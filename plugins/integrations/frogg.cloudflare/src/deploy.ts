// Pages and Workers deploys through wrangler, run without a shell in the workspace directory.
import type { ChildLike } from "./tunnels.ts";

export type RunFn = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => ChildLike;

export interface DeployResult { ok: boolean; url: string | null; output: string }

export interface DeployRecord {
  kind: "pages" | "worker";
  target: string;
  status: "running" | "success" | "failed";
  url: string | null;
  at: string;
  error?: string;
}

/** Last https URL wrangler printed that looks like a deployment (pages.dev / workers.dev / custom). */
export function parseDeployUrl(output: string): string | null {
  const urls = [...output.matchAll(/https:\/\/[^\s'"<>)]+/g)].map((m) => m[0].replace(/[.,]+$/, ""));
  const preferred = urls.filter((u) => /\.(pages|workers)\.dev/.test(u));
  return preferred.at(-1) ?? urls.filter((u) => !/cloudflare\.com|developers\./.test(u)).at(-1) ?? null;
}

export function wranglerArgs(kind: "pages" | "worker", o: { dir?: string; project?: string; branch?: string }): string[] {
  if (kind === "worker") return ["deploy"];
  if (!o.project) throw new Error("Name a Pages project (or set Default Pages project)");
  const args = ["pages", "deploy", o.dir ?? "dist", "--project-name", o.project];
  if (o.branch) args.push("--branch", o.branch);
  return args;
}

export function runWrangler(
  run: RunFn,
  command: string[],
  args: string[],
  opts: { cwd: string; token: string; accountId: string; timeoutMs?: number },
): Promise<DeployResult> {
  const [cmd, ...pre] = command;
  if (!cmd) return Promise.reject(new Error("Wrangler command is empty"));
  const env: NodeJS.ProcessEnv = { ...process.env, CLOUDFLARE_API_TOKEN: opts.token, CI: "1", WRANGLER_SEND_METRICS: "false" };
  if (opts.accountId) env.CLOUDFLARE_ACCOUNT_ID = opts.accountId;
  const child = run(cmd, [...pre, ...args], { cwd: opts.cwd, env });
  let output = "";
  const add = (b: Buffer | string) => { output = (output + b.toString()).slice(-20_000); };
  child.stdout?.on("data", add);
  child.stderr?.on("data", add);
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs ?? 10 * 60_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      // never echo the token back
      const clean = output.split(opts.token).join("***");
      resolve({ ok: code === 0, url: code === 0 ? parseDeployUrl(clean) : null, output: clean });
    });
  });
}
