// The Zapier panel: hooks, recent deliveries, Zaps.
import type { Zap } from "./api.ts";

export interface Delivery { at: string; hook: string; event: string; ok: boolean; error?: string; by: string }

export interface PanelInput {
  missing: string[];
  hookErrors: string[];
  hooks: string[];
  eventHook: string;
  agentHooks: string[];
  deliveries: Delivery[];
  zaps: Zap[] | null;
  zapsError: string | null;
}

export function renderPanel(p: PanelInput): string {
  if (p.missing.length)
    return `**Not configured.** Open this plugin's **Settings** and set: ${p.missing.join(", ")}.${p.hookErrors.length ? `\n\nHook problems: ${p.hookErrors.join("; ")}.` : ""}\n\nThe README explains how to create a catch hook.`;
  const out: string[] = ["### Hooks", ""];
  for (const h of p.hooks)
    out.push(`- **${h}**${h === p.eventHook ? " · agent events" : ""}${p.agentHooks.includes(h) ? " · agents may trigger" : ""}`);
  if (p.hookErrors.length) out.push("", `**Ignored:** ${p.hookErrors.join("; ")}`);
  out.push("");
  if (p.deliveries.length) {
    out.push("### Recent deliveries", "");
    for (const d of p.deliveries.slice(0, 10))
      out.push(`- ${d.ok ? "✓" : "✗"} ${d.at.slice(11, 16)} UTC \`${d.event}\` → **${d.hook}** (${d.by})${d.error ? ` — ${d.error}` : ""}`);
    out.push("");
  }
  if (p.zapsError) out.push(`**Zaps:** ${p.zapsError}`);
  else if (p.zaps) {
    out.push("### Zaps", "");
    if (!p.zaps.length) out.push("None visible to the token.");
    for (const z of p.zaps.slice(0, 25)) out.push(`- ${z.is_enabled ? "● on " : "○ off"} ${z.title || "(untitled)"}`);
  }
  return out.join("\n");
}
