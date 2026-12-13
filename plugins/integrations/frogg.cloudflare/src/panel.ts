// The Cloudflare panel: tunnels, recent deploys, analytics and alerts.
import { formatBytes, pct, type WorkerSummary, type ZoneSummary } from "./analytics.ts";
import type { DeployRecord } from "./deploy.ts";
import type { TunnelInfo } from "./tunnels.ts";

export interface PanelInput {
  missing: string[];
  tokenOk: boolean | null;
  tunnels: TunnelInfo[];
  deploys: DeployRecord[];
  zones: ZoneSummary[];
  workers: WorkerSummary[];
  alerts: { at: string; message: string }[];
  lastError: string | null;
  lastRefreshAt: string | null;
}

export function renderPanel(p: PanelInput): string {
  if (p.missing.length)
    return `**Not configured.** Open this plugin's **Settings** and set: ${p.missing.join(", ")}.\n\nThe README lists the token permissions each feature needs.`;
  const out: string[] = [];
  if (p.tokenOk === false) out.push("**API token rejected.** Check it under Settings, then run **Cloudflare: check API token**.", "");

  out.push("### Tunnels", "");
  if (!p.tunnels.length) out.push("None open. Use **Share dev server** or **Share workspace files** from a session, or ask an agent.", "");
  for (const t of p.tunnels)
    out.push(`- ${t.url ? `[${t.url}](${t.url})` : "_starting…_"} → \`${t.target}\` (${t.mode}${t.owner ? `, agent ${t.owner.slice(0, 8)}` : ""}) \`${t.id}\``);
  if (p.tunnels.length) out.push("");

  if (p.deploys.length) {
    out.push("### Deploys", "");
    for (const d of p.deploys.slice(0, 8))
      out.push(`- ${d.status === "success" ? "✓" : d.status === "failed" ? "✗" : "…"} ${d.kind} **${d.target}** ${d.url ? `[${d.url}](${d.url})` : ""}${d.error ? ` — ${d.error}` : ""} · ${d.at.slice(11, 16)} UTC`);
    out.push("");
  }

  if (p.zones.length || p.workers.length) {
    out.push("### Last 24 hours", "");
    for (const z of p.zones)
      out.push(`- **${z.zone}**: ${z.requests.toLocaleString("en")} requests, ${pct(z.status5xx, z.requests).toFixed(2)}% 5xx, ${pct(z.status4xx, z.requests).toFixed(2)}% 4xx, ${formatBytes(z.bytes)}, ${z.threats} threats`);
    for (const w of p.workers.slice(0, 10))
      out.push(`- Worker **${w.script}**: ${w.requests.toLocaleString("en")} invocations, ${w.errors} errors`);
    out.push("");
  }

  if (p.alerts.length) {
    out.push("### Alerts", "", ...p.alerts.slice(0, 10).map((a) => `- ${a.at.slice(11, 16)} UTC ${a.message}`), "");
  }
  if (p.lastError) out.push(`**Last error:** ${p.lastError}`);
  else if (p.lastRefreshAt) out.push(`Refreshed ${p.lastRefreshAt.slice(11, 16)} UTC.`);
  return out.join("\n");
}
