// frogg.notion: daemon entry. Search, read and (opt-in) write Notion pages and databases.
import type { PluginContext } from "@frogg/plugin-api";
import { NotionApi, titleOf, type Json } from "./api.ts";
import { missingConfig, parseConfig, type NotionConfig } from "./config.ts";
import { blocksToMarkdown, buildProperties, flattenProperties, markdownToBlocks } from "./markdown.ts";
import {
  ToolError, isUnderRoots, parseAppend, parseComment, parseCreatePage, parseQueryDatabase,
  parseReadPage, parseSearch, parseUpdateProperties,
} from "./tools.ts";

const MAX_BLOCKS = 400;
const APPEND_CHUNK = 100; // Notion's per-request children limit

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: NotionConfig = parseConfig(await ctx.settings.all());
  const api = new NotionApi({ token: () => config.apiToken, fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }) });
  ctx.settings.onChange(() => void ctx.settings.all().then((raw) => { config = parseConfig(raw); }));

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(" and ")} in the Notion plugin settings first`);
  };
  const lookup = (kind: string, id: string) =>
    kind === "page" ? api.page(id) : kind === "database" ? api.database(id) : api.block(id);
  const requireInRoots = async (kind: string, id: string) => {
    if (!(await isUnderRoots([kind, id], config.allowedRoots, lookup)))
      throw new ToolError("That page is outside the pages agents may write to (Notion settings → Writable roots).");
  };
  const requireWrites = () => {
    requireReady();
    if (!config.agentWrites) throw new ToolError("The host owner has not allowed agent writes (Notion settings → Let agents edit Notion).");
  };

  const summary = (o: Json) => ({ id: o.id, object: o.object, title: titleOf(o), url: o.url, lastEdited: o.last_edited_time });

  async function readBlocks(id: string, budget: { left: number }, depth: number): Promise<Json[]> {
    const out: Json[] = [];
    let cursor: string | undefined;
    do {
      const page = await api.children(id, cursor);
      for (const b of page.results) {
        if (budget.left-- <= 0) return out;
        if (b.has_children && depth < 2 && b.type !== "child_page" && b.type !== "child_database")
          b.children = await readBlocks(b.id, budget, depth + 1);
        out.push(b);
      }
      cursor = page.has_more ? page.next_cursor ?? undefined : undefined;
    } while (cursor && budget.left > 0);
    return out;
  }

  async function appendMarkdown(pageId: string, md: string): Promise<number> {
    const blocks = markdownToBlocks(md);
    for (let i = 0; i < blocks.length; i += APPEND_CHUNK) await api.append(pageId, blocks.slice(i, i + APPEND_CHUNK));
    return blocks.length;
  }

  async function createPage(a: ReturnType<typeof parseCreatePage>): Promise<Json> {
    let properties: Json;
    if (a.database) {
      const db = await api.database(a.database);
      const titleProp = Object.entries<Json>(db.properties).find(([, v]) => v.type === "title")?.[0];
      const values: Record<string, unknown> = { ...(a.properties ?? {}) };
      if (a.title && titleProp) values[titleProp] = a.title;
      properties = buildProperties(db.properties, values);
    } else {
      if (a.properties) throw new ToolError("properties only apply when creating a database row");
      properties = { title: { title: [{ type: "text", text: { content: a.title! } }] } };
    }
    const blocks = a.markdown ? markdownToBlocks(a.markdown) : [];
    const page = await api.createPage({
      parent: a.database ? { database_id: a.database } : { page_id: a.page },
      properties,
      children: blocks.slice(0, APPEND_CHUNK),
    });
    for (let i = APPEND_CHUNK; i < blocks.length; i += APPEND_CHUNK) await api.append(page.id, blocks.slice(i, i + APPEND_CHUNK));
    return page;
  }

  // Commands
  ctx.rpc.handle("notion.verify", async () => {
    requireReady();
    const me = await api.me();
    const found = await api.search("", undefined, 100);
    const msg = `Connected as ${me.name ?? "integration"}: ${found.results.length}${found.has_more ? "+" : ""} page(s)/database(s) shared with it`;
    ctx.ui.notify(msg, found.results.length ? "success" : "warning");
    return { bot: me.name, workspace: me.bot?.workspace_name ?? null, shared: found.results.length, hasMore: found.has_more };
  });

  // Session action: write a page summarising the session.
  ctx.rpc.handle("notion.log-session", async (params) => {
    requireReady();
    const agentId = (params as { agentId?: string } | null)?.agentId;
    if (!agentId) throw new Error("Open this from an agent session");
    const agent = await ctx.agents.get(agentId);
    if (!agent) throw new Error("Unknown agent");
    const [last, diff] = await Promise.all([
      ctx.agents.getLastAssistantMessage(agentId).catch(() => null),
      ctx.agents.getDiffStat(agentId).catch(() => null),
    ]);
    const title = agent.title?.trim() || `Frogg session ${agentId.slice(0, 8)}`;
    const md = [
      `- Agent: ${agent.provider}${agent.model ? ` (${agent.model})` : ""}`,
      agent.branch ? `- Branch: ${agent.branch}` : "",
      diff ? `- Changes: +${diff.additions} -${diff.deletions}` : "",
      `- Status: ${agent.status}`,
      "",
      "## Last message",
      last ?? "_none_",
    ].filter((l, i) => l || i > 3).join("\n");
    const target = config.tasksDatabaseId
      ? { database: config.tasksDatabaseId, title, markdown: md, properties: undefined }
      : config.defaultParentId
        ? { page: config.defaultParentId, title, markdown: md, properties: undefined }
        : null;
    if (!target) throw new Error("Set a Default parent page or Tasks database in the Notion plugin settings");
    const page = await createPage(target);
    ctx.ui.notify(`Logged to Notion: ${title}`, "success");
    return { url: page.url, id: page.id };
  });

  // Agent tools
  const tool = (id: string, fn: (params: unknown) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params) => {
      try {
        return await fn(params);
      } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
      }
    });

  tool("search", async (p) => {
    requireReady();
    const a = parseSearch(p);
    const r = await api.search(a.query, a.type, a.limit);
    return { results: r.results.map(summary), hasMore: r.has_more };
  });
  tool("read_page", async (p) => {
    requireReady();
    const a = parseReadPage(p);
    const page: Json = await api.page(a.page).catch(async (err): Promise<Json> => {
      // Ids of databases are often passed here; return the schema instead.
      if ((err as { status?: number }).status !== 404 && (err as { code?: string }).code !== "validation_error") throw err;
      const db = await api.database(a.page);
      return { ...db, _isDatabase: true };
    });
    if (page._isDatabase) {
      const props = Object.fromEntries(Object.entries<Json>(page.properties).map(([k, v]) => [k, v.type === "select" || v.type === "status" || v.type === "multi_select" ? { type: v.type, options: (v[v.type]?.options ?? []).map((o: Json) => o.name) } : { type: v.type }]));
      return { ...summary(page), schema: props };
    }
    const budget = { left: MAX_BLOCKS };
    const blocks = a.children ? await readBlocks(a.page, budget, 0) : [];
    return {
      ...summary(page),
      properties: flattenProperties(page.properties),
      markdown: blocksToMarkdown(blocks),
      truncated: budget.left <= 0,
    };
  });
  tool("query_database", async (p) => {
    requireReady();
    const a = parseQueryDatabase(p, config.tasksDatabaseId);
    const r = await api.queryDatabase(a.database, {
      page_size: a.limit,
      ...(a.filter ? { filter: a.filter } : {}),
      ...(a.sorts ? { sorts: a.sorts } : {}),
      ...(a.cursor ? { start_cursor: a.cursor } : {}),
    });
    return {
      rows: r.results.map((row) => ({ id: row.id, url: row.url, properties: flattenProperties(row.properties) })),
      nextCursor: r.has_more ? r.next_cursor : null,
    };
  });
  tool("create_page", async (p) => {
    requireWrites();
    const a = parseCreatePage(p, config.defaultParentId);
    await requireInRoots(a.database ? "database" : "page", (a.database ?? a.page)!);
    const page = await createPage(a);
    ctx.ui.notify(`Notion page created: ${titleOf(page)}`, "info");
    return summary(page);
  });
  tool("append_to_page", async (p) => {
    requireWrites();
    const a = parseAppend(p);
    await requireInRoots("page", a.page);
    return { appended: await appendMarkdown(a.page, a.markdown) };
  });
  tool("update_properties", async (p) => {
    requireWrites();
    const a = parseUpdateProperties(p);
    await requireInRoots("page", a.page);
    const page = await api.page(a.page);
    const dbId = page.parent?.type === "database_id" ? page.parent.database_id : null;
    if (!dbId) throw new ToolError("Only database rows have editable properties");
    const db = await api.database(dbId);
    const updated = await api.updatePage(a.page, { properties: buildProperties(db.properties, a.properties) });
    return { ...summary(updated), properties: flattenProperties(updated.properties) };
  });
  tool("add_comment", async (p) => {
    requireReady();
    if (!config.agentComments) throw new ToolError("The host owner has not allowed agent comments (Notion settings → Let agents comment).");
    const a = parseComment(p);
    await requireInRoots("page", a.page);
    const c = await api.comment(a.page, a.text);
    return { id: c.id };
  });

  ctx.log.info("notion: activated", { missing: missingConfig(config), writes: config.agentWrites });
}

export async function deactivate(): Promise<void> {}
