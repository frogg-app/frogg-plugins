// Tunnel manager: one cloudflared child per tunnel. Quick tunnels parse the trycloudflare URL
// from cloudflared's log; named tunnels are created through the API with a remote ingress rule
// and a proxied CNAME, then run with `cloudflared tunnel run --token`.
import { randomBytes } from "node:crypto";
import type { CloudflareApi } from "./api.ts";

export interface ChildLike {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: "exit", listener: (code: number | null) => void): unknown;
}
export type SpawnFn = (cmd: string, args: string[], env: NodeJS.ProcessEnv) => ChildLike;

export interface TunnelInfo {
  id: string;
  mode: "quick" | "named";
  target: string;
  url: string | null;
  status: "starting" | "up" | "exited";
  owner: string | null;
  label: string;
  startedAt: string;
  error?: string;
}

interface Entry { info: TunnelInfo; child: ChildLike; cleanup: () => Promise<void> }

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

export function parseQuickUrl(line: string): string | null {
  return line.match(QUICK_URL)?.[0] ?? null;
}

/** DNS-safe label from a hint. */
export function slug(hint: string): string {
  const s = hint.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || "frogg";
}

export interface TunnelDeps {
  spawn: SpawnFn;
  api: CloudflareApi;
  cloudflared: () => string;
  account: () => Promise<string>;
  onChange: (t: TunnelInfo) => void;
  timeoutMs?: number;
}

export class Tunnels {
  private entries = new Map<string, Entry>();
  private deps: TunnelDeps;
  constructor(deps: TunnelDeps) {
    this.deps = deps;
  }

  list(): TunnelInfo[] { return [...this.entries.values()].map((e) => ({ ...e.info })); }
  get(id: string): TunnelInfo | undefined { return this.entries.get(id)?.info; }
  findByTarget(target: string): TunnelInfo | undefined {
    return this.list().find((t) => t.target === target && t.status !== "exited");
  }

  async open(opts: { target: string; mode: "quick" | "named"; domain?: string; label?: string; owner?: string | null; onClose?: () => void }): Promise<TunnelInfo> {
    const existing = this.findByTarget(opts.target);
    if (existing) return existing;
    const id = randomBytes(4).toString("hex");
    const label = slug(opts.label ?? `frogg-${id}`);
    const info: TunnelInfo = {
      id, mode: opts.mode, target: opts.target, url: null, status: "starting",
      owner: opts.owner ?? null, label, startedAt: new Date().toISOString(),
    };
    let cleanup = async () => { opts.onClose?.(); };
    let args: string[];
    if (opts.mode === "quick") {
      args = ["tunnel", "--no-autoupdate", "--url", opts.target];
    } else {
      if (!opts.domain) throw new Error("Set Tunnel domain for named tunnels");
      const acct = await this.deps.account();
      const { api } = this.deps;
      const hostname = `${label}.${opts.domain}`;
      const t = await api.createTunnel(acct, `frogg-${label}-${id}`);
      const zone = await api.zone(opts.domain);
      let recordId: string | null = null;
      try {
        await api.configureTunnel(acct, t.id, hostname, opts.target);
        const existingRec = (await api.dnsRecords(zone.id)).find((r) => r.name === hostname);
        const rec = { type: "CNAME", name: hostname, content: `${t.id}.cfargotunnel.com`, proxied: true, ttl: 1 };
        recordId = existingRec ? (await api.updateDns(zone.id, existingRec.id, rec)).id : (await api.createDns(zone.id, rec)).id;
        const token = await api.tunnelToken(acct, t.id);
        args = ["tunnel", "--no-autoupdate", "run", "--token", token];
      } catch (err) {
        await api.deleteTunnel(acct, t.id).catch(() => undefined);
        throw err;
      }
      info.url = `https://${hostname}`;
      const prev = cleanup;
      cleanup = async () => {
        await prev();
        if (recordId) await api.deleteDns(zone.id, recordId).catch(() => undefined);
        await api.deleteTunnel(acct, t.id).catch(() => undefined);
      };
    }

    const child = this.deps.spawn(this.deps.cloudflared(), args, process.env);
    const entry: Entry = { info, child, cleanup };
    this.entries.set(id, entry);

    return await new Promise<TunnelInfo>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err); else resolve({ ...info });
      };
      const timer = setTimeout(() => {
        if (info.status === "starting") { void this.close(id); done(new Error("cloudflared did not come up in time")); }
      }, this.deps.timeoutMs ?? 30_000);
      const onData = (buf: Buffer | string) => {
        const text = buf.toString();
        if (opts.mode === "quick" && !info.url) {
          const url = parseQuickUrl(text);
          if (url) info.url = url;
        }
        if (info.status === "starting" && info.url && (opts.mode === "quick" || /Registered tunnel connection/i.test(text))) {
          info.status = "up";
          this.deps.onChange({ ...info });
          done();
        }
      };
      child.stderr?.on("data", onData);
      child.stdout?.on("data", onData);
      child.on("exit", (code) => {
        info.status = "exited";
        if (code) info.error = `cloudflared exited with code ${code}`;
        this.entries.delete(id);
        void cleanup();
        this.deps.onChange({ ...info });
        done(new Error(info.error ?? "cloudflared exited"));
      });
    });
  }

  async close(id: string): Promise<boolean> {
    const e = this.entries.get(id);
    if (!e) return false;
    this.entries.delete(id);
    e.child.kill("SIGTERM");
    e.info.status = "exited";
    await e.cleanup();
    this.deps.onChange({ ...e.info });
    return true;
  }

  async closeAll(): Promise<number> {
    const ids = [...this.entries.keys()];
    for (const id of ids) await this.close(id);
    return ids.length;
  }
}
