// Argument parsing and policy for the agent tools. Pure, so it is unit-tested directly.
import { normalizeId } from "./config.ts";

export class ToolError extends Error {}

type Obj = Record<string, unknown>;
const obj = (p: unknown): Obj => (p && typeof p === "object" && !Array.isArray(p) ? (p as Obj) : {});
const optStr = (v: unknown, k: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${k} must be a string`);
  return v.trim() || undefined;
};
const id = (v: unknown, k: string): string => {
  const s = optStr(v, k);
  const n = normalizeId(s);
  if (!n) throw new ToolError(`${k} must be a Notion page/database id or URL`);
  return n;
};
const optId = (v: unknown, k: string): string | undefined => (optStr(v, k) === undefined ? undefined : id(v, k));
const optObj = (v: unknown, k: string): Obj | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new ToolError(`${k} must be an object`);
  return v as Obj;
};
const MAX_MD = 50_000;
const markdown = (v: unknown, k: string, required: boolean): string | undefined => {
  const s = typeof v === "string" ? v : v === undefined ? undefined : (() => { throw new ToolError(`${k} must be a string`); })();
  if (required && !s?.trim()) throw new ToolError(`${k} is required`);
  if (s && s.length > MAX_MD) throw new ToolError(`${k} is longer than ${MAX_MD} characters`);
  return s;
};

export function parseSearch(p: unknown) {
  const o = obj(p);
  const type = o.type;
  if (type !== undefined && type !== "page" && type !== "database") throw new ToolError("type must be page or database");
  const limit = o.limit === undefined ? 20 : Number(o.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ToolError("limit must be 1-100");
  return { query: optStr(o.query, "query") ?? "", type: type as "page" | "database" | undefined, limit };
}

export function parseReadPage(p: unknown) {
  const o = obj(p);
  return { page: id(o.page, "page"), children: o.children !== false };
}

export function parseQueryDatabase(p: unknown, fallback: string) {
  const o = obj(p);
  const database = optId(o.database, "database") ?? fallback;
  if (!database) throw new ToolError("database is required (no default Tasks database set)");
  const limit = o.limit === undefined ? 25 : Number(o.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ToolError("limit must be 1-100");
  const sorts = o.sorts;
  if (sorts !== undefined && !Array.isArray(sorts)) throw new ToolError("sorts must be an array");
  return { database, filter: optObj(o.filter, "filter"), sorts: sorts as Obj[] | undefined, limit, cursor: optStr(o.cursor, "cursor") };
}

export function parseCreatePage(p: unknown, fallbackParent: string) {
  const o = obj(p);
  const database = optId(o.database, "database");
  const parent = optId(o.parent, "parent");
  if (database && parent) throw new ToolError("Give parent or database, not both");
  const target = database ? { database } : { page: parent ?? fallbackParent };
  if (!database && !target.page) throw new ToolError("parent is required (no default parent page set)");
  const title = optStr(o.title, "title");
  if (!title && !database) throw new ToolError("title is required");
  return { ...target, title, markdown: markdown(o.markdown, "markdown", false), properties: optObj(o.properties, "properties") };
}

export function parseAppend(p: unknown) {
  const o = obj(p);
  return { page: id(o.page, "page"), markdown: markdown(o.markdown, "markdown", true)! };
}

export function parseUpdateProperties(p: unknown) {
  const o = obj(p);
  const properties = optObj(o.properties, "properties");
  if (!properties || !Object.keys(properties).length) throw new ToolError("properties is required");
  return { page: id(o.page, "page"), properties };
}

export function parseComment(p: unknown) {
  const o = obj(p);
  const text = optStr(o.text, "text");
  if (!text) throw new ToolError("text is required");
  if (text.length > 2000) throw new ToolError("text is longer than 2000 characters");
  return { page: id(o.page, "page"), text };
}

/** Parent reference of a Notion page/database/block, as [kind, id]. */
export function parentOf(o: Record<string, any>): [string, string] | null {
  const p = o?.parent;
  if (!p) return null;
  if (p.type === "page_id") return ["page", p.page_id];
  if (p.type === "database_id") return ["database", p.database_id];
  if (p.type === "block_id") return ["block", p.block_id];
  return null; // workspace
}

/**
 * True when `start` is, or sits under, one of `roots`. `lookup` fetches an object by kind and id.
 * An empty `roots` allows everything the integration can see.
 */
export async function isUnderRoots(
  start: [string, string],
  roots: string[],
  lookup: (kind: string, id: string) => Promise<Record<string, any>>,
  maxDepth = 12,
): Promise<boolean> {
  if (!roots.length) return true;
  let cur: [string, string] | null = start;
  for (let d = 0; cur && d <= maxDepth; d++) {
    if (roots.includes(normalizeId(cur[1]))) return true;
    cur = parentOf(await lookup(cur[0], cur[1]));
  }
  return false;
}
