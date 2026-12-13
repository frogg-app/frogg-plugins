// Figma REST client and the pure helpers behind the agent tools.
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const BASE = "https://api.figma.com/v1";

export class FigmaApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface FigmaConfig {
  accessToken: string;
  allowedFiles: string[];
  allowComments: boolean;
}

/** File key and optional node id from a key or a figma.com URL. node-id=1-2 means node 1:2. */
export function parseFileRef(value: string): { fileKey: string; nodeId: string | null } {
  const v = value.trim();
  const m = v.match(/figma\.com\/(?:file|design|proto|board)\/([A-Za-z0-9]+)/);
  if (m) {
    const node = v.match(/[?&]node-id=([^&#]+)/)?.[1];
    return { fileKey: m[1]!, nodeId: node ? decodeURIComponent(node).replace("-", ":") : null };
  }
  if (/^[A-Za-z0-9]{10,64}$/.test(v)) return { fileKey: v, nodeId: null };
  throw new Error(`Not a Figma file key or URL: ${value}`);
}

export function parseConfig(raw: Record<string, unknown>): FigmaConfig {
  const files = typeof raw.allowedFiles === "string" ? raw.allowedFiles : "";
  return {
    accessToken: typeof raw.accessToken === "string" ? raw.accessToken.trim() : "",
    allowedFiles: files
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((f) => {
        try {
          return parseFileRef(f).fileKey;
        } catch {
          return "";
        }
      })
      .filter(Boolean),
    allowComments: typeof raw.allowComments === "boolean" ? raw.allowComments : true,
  };
}

export function checkFile(config: FigmaConfig, fileKey: string): void {
  if (!config.accessToken) throw new Error("Figma is not set up on this host: the owner must add a personal access token in the Figma plugin settings.");
  if (config.allowedFiles.length && !config.allowedFiles.includes(fileKey))
    throw new Error(`File ${fileKey} is not in this host's allowed Figma files.`);
}

type Node = Record<string, unknown> & { id: string; name: string; type: string; children?: Node[] };

/** Page/frame outline to a depth. */
export function outline(node: Node, depth: number): unknown {
  const box = node.absoluteBoundingBox as { width?: number; height?: number } | undefined;
  return {
    id: node.id,
    name: node.name,
    type: node.type,
    ...(box?.width ? { size: `${Math.round(box.width)}×${Math.round(box.height ?? 0)}` } : {}),
    ...(node.children && depth > 0
      ? { children: node.children.map((c) => outline(c, depth - 1)) }
      : node.children
        ? { childCount: node.children.length }
        : {}),
  };
}

const KEEP = [
  "id", "name", "type", "visible", "absoluteBoundingBox", "layoutMode", "primaryAxisAlignItems",
  "counterAxisAlignItems", "itemSpacing", "paddingLeft", "paddingRight", "paddingTop", "paddingBottom",
  "layoutSizingHorizontal", "layoutSizingVertical", "layoutWrap", "fills", "strokes", "strokeWeight",
  "cornerRadius", "rectangleCornerRadii", "effects", "opacity", "blendMode", "characters", "style",
  "styles", "boundVariables", "componentId", "componentProperties", "constraints", "clipsContent",
] as const;

/** Implementation-relevant properties only; drops geometry blobs, plugin data and export settings. */
export function inspect(node: Node, depth: number): unknown {
  const out: Record<string, unknown> = {};
  for (const k of KEEP) if (node[k] !== undefined) out[k] = node[k];
  if (node.children) {
    out.children = depth > 0 ? node.children.map((c) => inspect(c, depth - 1)) : undefined;
    if (depth <= 0) out.childCount = node.children.length;
  }
  return out;
}

export function commentText(message: string, imageUrl?: string): string {
  const url = imageUrl?.trim();
  if (url && !/^https?:\/\//.test(url)) throw new Error("imageUrl must be an http(s) URL");
  return url ? `${message.trim()}\n\nScreenshot: ${url}` : message.trim();
}

export class FigmaClient {
  private readonly token: () => string;
  private readonly fetchImpl: Fetch;
  constructor(token: () => string, fetchImpl: Fetch = (u, i) => fetch(u, i)) {
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${BASE}${path}`, {
      method,
      headers: { "x-figma-token": this.token(), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as T & { err?: string; message?: string };
    if (!res.ok) throw new FigmaApiError(res.status, json.err ?? json.message ?? res.statusText);
    return json;
  }

  file(key: string, depth: number) {
    return this.call<{ name: string; lastModified: string; version: string; document: Node }>(
      "GET",
      `/files/${key}?depth=${depth}`,
    );
  }

  nodes(key: string, ids: string[], depth: number) {
    return this.call<{ nodes: Record<string, { document: Node } | null> }>(
      "GET",
      `/files/${key}/nodes?ids=${encodeURIComponent(ids.join(","))}&depth=${depth + 1}`,
    );
  }

  images(key: string, ids: string[], format: string, scale: number) {
    return this.call<{ images: Record<string, string | null> }>(
      "GET",
      `/images/${key}?ids=${encodeURIComponent(ids.join(","))}&format=${format}&scale=${scale}`,
    );
  }

  styles(key: string) {
    return this.call<{ meta: { styles: { key: string; name: string; style_type: string; node_id: string; description: string }[] } }>(
      "GET",
      `/files/${key}/styles`,
    );
  }

  variables(key: string) {
    return this.call<{
      meta: {
        variables: Record<string, { id: string; name: string; resolvedType: string; valuesByMode: Record<string, unknown>; variableCollectionId: string }>;
        variableCollections: Record<string, { id: string; name: string; modes: { modeId: string; name: string }[] }>;
      };
    }>("GET", `/files/${key}/variables/local`);
  }

  comments(key: string) {
    return this.call<{ comments: { id: string; message: string; created_at: string; user: { handle: string }; resolved_at: string | null; client_meta?: { node_id?: string } }[] }>(
      "GET",
      `/files/${key}/comments`,
    );
  }

  postComment(key: string, message: string, nodeId?: string) {
    return this.call<{ id: string }>("POST", `/files/${key}/comments`, {
      message,
      ...(nodeId ? { client_meta: { node_id: nodeId, node_offset: { x: 0, y: 0 } } } : {}),
    });
  }
}
