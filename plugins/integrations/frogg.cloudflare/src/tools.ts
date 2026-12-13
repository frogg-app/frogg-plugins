// Argument parsing and policy for the agent tools. Pure, so it is unit-tested directly.
export class ToolError extends Error {}

type Obj = Record<string, unknown>;
const obj = (p: unknown): Obj => (p && typeof p === "object" && !Array.isArray(p) ? (p as Obj) : {});
const optStr = (v: unknown, k: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${k} must be a string`);
  return v.trim();
};

export function parseTunnelOpen(p: unknown): { port?: number; path?: string; subdomain?: string } {
  const o = obj(p);
  const port = o.port === undefined ? undefined : Number(o.port);
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new ToolError("port must be 1-65535");
  const path = optStr(o.path, "path");
  if ((port === undefined) === (path === undefined)) throw new ToolError("Give exactly one of port or path");
  return { port, path, subdomain: optStr(o.subdomain, "subdomain") };
}

export function parseDeploy(p: unknown): { kind: "pages" | "worker"; path?: string; project?: string; branch?: string } {
  const o = obj(p);
  if (o.kind !== "pages" && o.kind !== "worker") throw new ToolError("kind must be pages or worker");
  const branch = optStr(o.branch, "branch");
  if (branch && !/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) throw new ToolError("invalid branch");
  const project = optStr(o.project, "project");
  if (project && !/^[a-z0-9-]{1,58}$/.test(project)) throw new ToolError("invalid project name");
  return { kind: o.kind, path: optStr(o.path, "path"), project, branch };
}

export const DNS_TYPES = ["A", "AAAA", "CNAME", "TXT", "MX", "NS", "SRV", "CAA", "HTTPS", "SVCB"];

export function parseDnsWrite(p: unknown) {
  const o = obj(p);
  const zone = optStr(o.zone, "zone");
  if (!zone) throw new ToolError("zone is required");
  const action = o.action;
  if (action !== "create" && action !== "update" && action !== "delete") throw new ToolError("action must be create, update or delete");
  const id = optStr(o.id, "id");
  if (action !== "create" && !id) throw new ToolError(`id is required to ${action}`);
  const type = optStr(o.type, "type")?.toUpperCase();
  if (type && !DNS_TYPES.includes(type)) throw new ToolError(`unsupported record type ${type}`);
  const record = {
    type, name: optStr(o.name, "name"), content: optStr(o.content, "content"),
    ttl: o.ttl === undefined ? undefined : Number(o.ttl),
    proxied: typeof o.proxied === "boolean" ? o.proxied : undefined,
  };
  if (action === "create" && (!record.type || !record.name || !record.content)) throw new ToolError("create needs type, name and content");
  return { zone, action, id, record } as const;
}

export function parseZoneArg(p: unknown): { zone?: string; hours: number } {
  const o = obj(p);
  const h = o.hours === undefined ? 24 : Number(o.hours);
  if (!Number.isInteger(h) || h < 1 || h > 72) throw new ToolError("hours must be 1-72");
  return { zone: optStr(o.zone, "zone"), hours: h };
}
