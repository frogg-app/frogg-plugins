// The Netlify panel: watched sites' latest deploys, deploys started from Frogg, alerts.
import type { Deploy } from "./api.ts";
import { deployUrl } from "./api.ts";

export interface LocalDeploy { site: string; status: "running" | "ready" | "failed"; url: string | null; draft: boolean; at: string; error?: string; id?: string }

export interface PanelInput {
  missing: string[];
  tokenOk: boolean | null;
  sites: { name: string; url: string; deploys: Deploy[] }[];
  local: LocalDeploy[];
  alerts: { at: string; message: string }[];
  lastError: string | null;
  lastRefreshAt: string | null;
}

const icon = (state: string) => (state === "ready" ? "✓" : state === "error" || state === "failed" || state === "rejected" ? "✗" : "…");
const hm = (iso: string) => `${iso.slice(11, 16)} UTC`;

/** A deploy that failed and should raise an alert. */
export function isFailed(d: Deploy): boolean {
  return d.state === "error";
}

export function renderPanel(p: PanelInput): string {
  if (p.missing.length)
    return `**Not configured.** Open this plugin's **Settings** and set: ${p.missing.join(", ")}.\n\nThe README explains which token to create.`;
  const out: string[] = [];
  if (p.tokenOk === false) out.push("**Access token rejected.** Check it under Settings, then run **Netlify: check access token**.", "");

  if (p.local.length) {
    out.push("### Deploys from Frogg", "");
    for (const d of p.local.slice(0, 8))
      out.push(`- ${icon(d.status)} ${d.draft ? "draft" : "production"} **${d.site}** ${d.url ? `[${d.url}](${d.url})` : ""}${d.error ? ` — ${d.error}` : ""} · ${hm(d.at)}`);
    out.push("");
  }

  if (!p.sites.length) out.push("No watched sites. Set **Default site** or **Watched sites** in Settings.", "");
  for (const s of p.sites) {
    out.push(`### [${s.name}](${s.url})`, "");
    if (!s.deploys.length) out.push("No deploys yet.");
    for (const d of s.deploys.slice(0, 5)) {
      const u = deployUrl(d);
      out.push(`- ${icon(d.state)} ${d.context ?? "deploy"}${d.branch ? ` \`${d.branch}\`` : ""} ${d.state}${u ? ` [preview](${u})` : ""}${d.error_message ? ` — ${d.error_message.slice(0, 160)}` : ""} · ${hm(d.created_at)}`);
    }
    out.push("");
  }

  if (p.alerts.length) out.push("### Alerts", "", ...p.alerts.slice(0, 10).map((a) => `- ${hm(a.at)} ${a.message}`), "");
  if (p.lastError) out.push(`**Last error:** ${p.lastError}`);
  else if (p.lastRefreshAt) out.push(`Refreshed ${hm(p.lastRefreshAt)}.`);
  return out.join("\n");
}
