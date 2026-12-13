// frogg.figma: daemon entry. Registers the agent tools declared in frogg-plugin.json.
import type { PluginContext } from "@frogg/plugin-api";
import { FigmaApiError, FigmaClient, checkFile, commentText, inspect, outline, parseConfig, parseFileRef, type FigmaConfig } from "./figma.ts";

interface Args {
  file?: unknown;
  depth?: unknown;
  nodeIds?: unknown;
  format?: unknown;
  scale?: unknown;
  message?: unknown;
  nodeId?: unknown;
  imageUrl?: unknown;
}

const int = (v: unknown, d: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d;

export function registerTools(ctx: PluginContext, figma: FigmaClient, config: () => FigmaConfig): void {
  const target = (params: unknown) => {
    const a = (params ?? {}) as Args;
    if (typeof a.file !== "string") throw new Error("file is required");
    const ref = parseFileRef(a.file);
    checkFile(config(), ref.fileKey);
    const ids = Array.isArray(a.nodeIds) ? a.nodeIds.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
    if (!ids.length && ref.nodeId) ids.push(ref.nodeId);
    return { a, key: ref.fileKey, ids };
  };
  const tool = (id: string, fn: (params: unknown) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params) => {
      try {
        return await fn(params);
      } catch (err) {
        if (err instanceof FigmaApiError && err.status === 403)
          throw new Error(`Figma refused access (403): ${err.message}. The token may lack the scope or file access.`);
        throw err;
      }
    });

  tool("figma_file", async (p) => {
    const { a, key } = target(p);
    const depth = int(a.depth, 2, 1, 4);
    const f = await figma.file(key, depth);
    return { name: f.name, lastModified: f.lastModified, version: f.version, pages: (f.document.children ?? []).map((c) => outline(c, depth - 1)) };
  });

  tool("figma_nodes", async (p) => {
    const { a, key, ids } = target(p);
    if (!ids.length) throw new Error("Pass nodeIds, or a URL with ?node-id=");
    const depth = int(a.depth, 2, 0, 6);
    const res = await figma.nodes(key, ids, depth);
    return Object.fromEntries(Object.entries(res.nodes).map(([id, n]) => [id, n ? inspect(n.document, depth) : null]));
  });

  tool("figma_export", async (p) => {
    const { a, key, ids } = target(p);
    if (!ids.length) throw new Error("Pass nodeIds, or a URL with ?node-id=");
    const format = typeof a.format === "string" && ["png", "jpg", "svg", "pdf"].includes(a.format) ? a.format : "png";
    const scale = typeof a.scale === "number" ? Math.min(4, Math.max(0.5, a.scale)) : 2;
    const res = await figma.images(key, ids, format, scale);
    return { format, scale, images: res.images, note: "URLs expire; download them now (e.g. curl -o)." };
  });

  tool("figma_tokens", async (p) => {
    const { key } = target(p);
    const styles = (await figma.styles(key)).meta.styles.map((s) => ({ name: s.name, type: s.style_type, nodeId: s.node_id, description: s.description || undefined }));
    let variables: unknown = null;
    let variablesNote: string | undefined;
    try {
      const v = (await figma.variables(key)).meta;
      variables = Object.values(v.variableCollections).map((c) => ({
        collection: c.name,
        modes: c.modes.map((m) => m.name),
        variables: Object.values(v.variables)
          .filter((x) => x.variableCollectionId === c.id)
          .map((x) => ({
            name: x.name,
            type: x.resolvedType,
            values: Object.fromEntries(c.modes.map((m) => [m.name, x.valuesByMode[m.modeId]])),
          })),
      }));
    } catch (err) {
      if (!(err instanceof FigmaApiError)) throw err;
      variablesNote = `Variables unavailable (${err.status}): needs an Enterprise plan and the file_variables:read scope. Inspect node fills/boundVariables instead.`;
    }
    return { styles, variables, ...(variablesNote ? { variablesNote } : {}) };
  });

  tool("figma_comments", async (p) => {
    const { key } = target(p);
    const res = await figma.comments(key);
    return res.comments
      .slice(0, 100)
      .map((c) => ({ id: c.id, by: c.user.handle, at: c.created_at, resolved: !!c.resolved_at, nodeId: c.client_meta?.node_id, message: c.message }));
  });

  tool("figma_comment", async (p) => {
    const { a, key } = target(p);
    if (!config().allowComments) throw new Error("The host owner turned off Figma commenting for agents.");
    if (typeof a.message !== "string" || !a.message.trim()) throw new Error("message is required");
    const text = commentText(a.message, typeof a.imageUrl === "string" ? a.imageUrl : undefined);
    const nodeId = typeof a.nodeId === "string" && a.nodeId ? a.nodeId : undefined;
    const res = await figma.postComment(key, text, nodeId);
    return { id: res.id, posted: true };
  });
}

export default async function activate(ctx: PluginContext): Promise<void> {
  let config = parseConfig(await ctx.settings.all());
  ctx.settings.onChange(() => {
    void ctx.settings.all().then((raw) => {
      config = parseConfig(raw);
    });
  });
  const figma = new FigmaClient(() => config.accessToken, (u, i) => fetch(u, { ...i, signal: ctx.signal }));
  registerTools(ctx, figma, () => config);
  ctx.log.info(config.accessToken ? "figma: ready" : "figma: no token set");
}
