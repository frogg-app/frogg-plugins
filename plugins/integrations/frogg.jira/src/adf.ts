// Atlassian Document Format: plain text in, plain text out. REST v3 uses ADF for rich text.
export interface AdfNode { type: string; text?: string; content?: AdfNode[]; attrs?: Record<string, unknown> }

export interface AdfDoc { type: "doc"; version: 1; content: AdfNode[] }

export function textToAdf(text: string): AdfDoc {
  const paras = text.replace(/\r\n/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return {
    type: "doc",
    version: 1,
    content: paras.map((p) => {
      const lines = p.split("\n");
      const content: AdfNode[] = [];
      lines.forEach((l, i) => {
        if (i) content.push({ type: "hardBreak" });
        if (l) content.push({ type: "text", text: l });
      });
      return { type: "paragraph", content };
    }),
  };
}

const BLOCK = new Set(["paragraph", "heading", "blockquote", "codeBlock", "listItem", "rule", "panel", "tableRow"]);

export function adfToText(node: unknown): string {
  if (!node || typeof node !== "object") return typeof node === "string" ? node : "";
  const n = node as AdfNode;
  if (n.type === "text") return n.text ?? "";
  if (n.type === "hardBreak") return "\n";
  if (n.type === "mention" || n.type === "emoji") return String(n.attrs?.text ?? n.attrs?.shortName ?? "");
  if (n.type === "inlineCard") return String(n.attrs?.url ?? "");
  const inner = (n.content ?? []).map(adfToText).join(n.type === "tableRow" ? " | " : "");
  if (n.type === "listItem") return `- ${inner.trim()}\n`;
  if (n.type === "codeBlock") return "```\n" + inner + "\n```\n\n";
  return BLOCK.has(n.type) ? inner.trimEnd() + "\n\n" : inner;
}

export const plain = (node: unknown): string => adfToText(node).replace(/\n{3,}/g, "\n\n").trim();
