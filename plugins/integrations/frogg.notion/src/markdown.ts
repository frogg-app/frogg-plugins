// Conversions between Notion blocks/properties and the plain shapes agents read and write.
import { plain, richText, type Json } from "./api.ts";

/** Renders one level of blocks as Markdown. Children are indented by the caller. */
export function blocksToMarkdown(blocks: Json[], indent = ""): string {
  const out: string[] = [];
  let n = 0;
  for (const b of blocks) {
    const d: Json = b[b.type] ?? {};
    const t = plain(d.rich_text);
    n = b.type === "numbered_list_item" ? n + 1 : 0;
    let line: string;
    switch (b.type) {
      case "paragraph": line = t; break;
      case "heading_1": line = `# ${t}`; break;
      case "heading_2": line = `## ${t}`; break;
      case "heading_3": line = `### ${t}`; break;
      case "bulleted_list_item": line = `- ${t}`; break;
      case "numbered_list_item": line = `${n}. ${t}`; break;
      case "to_do": line = `- [${d.checked ? "x" : " "}] ${t}`; break;
      case "toggle": line = `- ${t}`; break;
      case "quote": line = `> ${t}`; break;
      case "callout": line = `> ${d.icon?.emoji ? d.icon.emoji + " " : ""}${t}`; break;
      case "code": line = "```" + (d.language && d.language !== "plain text" ? d.language : "") + "\n" + t + "\n```"; break;
      case "divider": line = "---"; break;
      case "child_page": line = `[page: ${d.title}](notion:${b.id})`; break;
      case "child_database": line = `[database: ${d.title}](notion:${b.id})`; break;
      case "bookmark": case "embed": case "link_preview": line = d.url ?? ""; break;
      case "image": case "file": case "pdf": case "video":
        line = `[${b.type}: ${plain(d.caption) || d.name || ""}](${d.external?.url ?? d.file?.url ?? ""})`; break;
      case "equation": line = `$$${d.expression}$$`; break;
      case "table_row": line = `| ${(d.cells ?? []).map(plain).join(" | ")} |`; break;
      default: line = t ? t : `[${b.type}]`;
    }
    out.push(line.split("\n").map((l) => indent + l).join("\n"));
    if (Array.isArray(b.children) && b.children.length) out.push(blocksToMarkdown(b.children, indent + "  "));
  }
  return out.join("\n");
}

const CODE_LANGS = new Set(["bash", "c", "c++", "c#", "css", "diff", "docker", "go", "graphql", "html", "java", "javascript", "json", "kotlin", "markdown", "python", "ruby", "rust", "shell", "sql", "swift", "typescript", "yaml"]);
const block = (type: string, text: string, extra: Json = {}): Json => ({ object: "block", type, [type]: { rich_text: richText(text), ...extra } });

/** Parses a practical Markdown subset into Notion blocks (flat; no nesting). */
export function markdownToBlocks(md: string): Json[] {
  const out: Json[] = [];
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = line.match(/^```\s*([\w+#-]*)\s*$/);
    if (fence) {
      const body: string[] = [];
      while (++i < lines.length && !/^```\s*$/.test(lines[i]!)) body.push(lines[i]!);
      const lang = fence[1]!.toLowerCase().replace(/^(ts)$/, "typescript").replace(/^(js)$/, "javascript").replace(/^(sh)$/, "shell");
      out.push(block("code", body.join("\n"), { language: CODE_LANGS.has(lang) ? lang : "plain text" }));
      continue;
    }
    if (!line.trim()) continue;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) out.push(block(`heading_${m[1]!.length}`, m[2]!));
    else if ((m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/))) out.push(block("to_do", m[2]!, { checked: m[1] !== " " }));
    else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) out.push(block("bulleted_list_item", m[1]!));
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) out.push(block("numbered_list_item", m[1]!));
    else if ((m = line.match(/^>\s?(.*)$/))) out.push(block("quote", m[1]!));
    else if (/^(-{3,}|\*{3,})\s*$/.test(line)) out.push({ object: "block", type: "divider", divider: {} });
    else out.push(block("paragraph", line));
  }
  return out;
}

/** A property value flattened to something JSON-friendly. */
export function propertyValue(p: Json): unknown {
  switch (p?.type) {
    case "title": case "rich_text": return plain(p[p.type]);
    case "number": return p.number;
    case "select": case "status": return p[p.type]?.name ?? null;
    case "multi_select": return (p.multi_select ?? []).map((o: Json) => o.name);
    case "date": return p.date ? (p.date.end ? `${p.date.start}/${p.date.end}` : p.date.start) : null;
    case "checkbox": return p.checkbox;
    case "url": case "email": case "phone_number": return p[p.type];
    case "people": return (p.people ?? []).map((u: Json) => u.name ?? u.id);
    case "relation": return (p.relation ?? []).map((r: Json) => r.id);
    case "formula": return p.formula?.[p.formula?.type] ?? null;
    case "rollup": return p.rollup?.[p.rollup?.type] ?? null;
    case "created_time": case "last_edited_time": return p[p.type];
    case "unique_id": return p.unique_id ? `${p.unique_id.prefix ? p.unique_id.prefix + "-" : ""}${p.unique_id.number}` : null;
    default: return null;
  }
}

export function flattenProperties(props: Json | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries<Json>(props ?? {})) out[k] = propertyValue(v);
  return out;
}

/**
 * Builds a Notion property payload from plain values using the database schema.
 * Throws on unknown properties or types that can't be set from a plain value.
 */
export function buildProperties(schema: Json, values: Record<string, unknown>): Json {
  const out: Json = {};
  for (const [name, value] of Object.entries(values)) {
    const def: Json | undefined = schema[name];
    if (!def) throw new Error(`Unknown property "${name}"; have: ${Object.keys(schema).join(", ")}`);
    const s = value === null || value === undefined ? "" : String(value);
    switch (def.type) {
      case "title": case "rich_text": out[name] = { [def.type]: richText(s) }; break;
      case "number": {
        const n = Number(value);
        if (value !== null && !Number.isFinite(n)) throw new Error(`"${name}" needs a number`);
        out[name] = { number: value === null ? null : n };
        break;
      }
      case "select": case "status": out[name] = { [def.type]: s ? { name: s } : null }; break;
      case "multi_select": {
        const arr = Array.isArray(value) ? value.map(String) : s.split(",").map((x) => x.trim()).filter(Boolean);
        out[name] = { multi_select: arr.map((n) => ({ name: n })) };
        break;
      }
      case "date": {
        if (!s) { out[name] = { date: null }; break; }
        const [start, end] = s.split("/");
        out[name] = { date: { start, ...(end ? { end } : {}) } };
        break;
      }
      case "checkbox": out[name] = { checkbox: value === true || s === "true" }; break;
      case "url": case "email": case "phone_number": out[name] = { [def.type]: s || null }; break;
      default: throw new Error(`Property "${name}" (${def.type}) can't be set by this plugin`);
    }
  }
  return out;
}
