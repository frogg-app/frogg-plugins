// `vercel deploy` run without a shell in the workspace directory.
import type { ChildProcess } from "node:child_process";

export type ChildLike = Pick<ChildProcess, "stdout" | "stderr" | "kill"> & { on(ev: "exit", fn: (code: number | null) => void): unknown };
export type RunFn = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => ChildLike;

export interface DeployResult { ok: boolean; url: string | null; output: string }

export interface DeployRecord {
  target: string;
  production: boolean;
  status: "running" | "success" | "failed";
  url: string | null;
  at: string;
  error?: string;
}

/** The deployment URL the CLI printed (stdout's last vercel.app/https line). */
export function parseDeployUrl(output: string): string | null {
  const urls = [...output.matchAll(/https:\/\/[^\s'"<>)\]]+/g)].map((m) => m[0].replace(/[.,]+$/, ""));
  const ok = urls.filter((u) => !/vercel\.com\/(docs|[^/]+\/[^/]+\/[A-Za-z0-9]+$)|nextjs\.org|github\.com/.test(u));
  return ok.filter((u) => /\.vercel\.app/.test(u)).at(-1) ?? ok.at(-1) ?? null;
}

export function vercelArgs(o: { production: boolean; teamId: string }): string[] {
  const args = ["deploy", "--yes"];
  if (o.production) args.push("--prod");
  if (o.teamId) args.push("--scope", o.teamId);
  return args;
}

export function runVercel(
  run: RunFn,
  command: string[],
  args: string[],
  opts: { cwd: string; token: string; timeoutMs?: number },
): Promise<DeployResult> {
  const [cmd, ...pre] = command;
  if (!cmd) return Promise.reject(new Error("Vercel CLI command is empty"));
  // VERCEL_TOKEN keeps the token out of the process list.
  const env: NodeJS.ProcessEnv = { ...process.env, VERCEL_TOKEN: opts.token, CI: "1", VERCEL_TELEMETRY_DISABLED: "1" };
  const child = run(cmd, [...pre, ...args], { cwd: opts.cwd, env });
  let stdout = "";
  let output = "";
  const add = (b: Buffer | string) => { output = (output + b.toString()).slice(-20_000); };
  child.stdout?.on("data", (b: Buffer | string) => { stdout = (stdout + b.toString()).slice(-4_000); add(b); });
  child.stderr?.on("data", add);
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs ?? 15 * 60_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      const redact = (s: string) => s.split(opts.token).join("***");
      const clean = redact(output);
      resolve({ ok: code === 0, url: code === 0 ? parseDeployUrl(redact(stdout)) ?? parseDeployUrl(clean) : null, output: clean });
    });
  });
}
