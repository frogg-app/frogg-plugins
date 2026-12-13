// The Sentry panel: unresolved issues per project, recent alerts.
import type { issueSummary } from "./format.ts";

export interface PanelInput {
  missing: string[];
  org: string;
  baseUrl: string;
  tokenOk: boolean | null;
  issues: ReturnType<typeof issueSummary>[];
  alerts: { at: string; message: string }[];
  lastError: string | null;
  lastRefreshAt: string | null;
}

const esc = (s: string) => s.replace(/([\\`*_[\]|<>])/g, "\\$1");

export function renderPanel(p: PanelInput): string {
  if (p.missing.length)
    return `**Not configured.** Open this plugin's **Settings** and set: ${p.missing.join(", ")}.\n\nThe README lists the token scopes needed.`;
  const out: string[] = [];
  if (p.tokenOk === false) out.push("**Auth token rejected.** Check it under Settings, then run **Sentry: check auth token**.", "");
  out.push(`### Unresolved issues · [${esc(p.org)}](${p.baseUrl}/organizations/${encodeURIComponent(p.org)}/issues/)`, "");
  if (!p.issues.length) out.push(p.lastRefreshAt ? "None in the last 14 days." : "_Loading…_", "");
  for (const i of p.issues.slice(0, 15))
    out.push(`- [\`${i.shortId}\`](${i.url}) **${esc(i.title.slice(0, 100))}** — ${i.events.toLocaleString("en")} events, ${i.users} users · ${i.project} · last ${i.lastSeen.slice(0, 16).replace("T", " ")} UTC`);
  if (p.issues.length) out.push("");
  if (p.alerts.length) out.push("### New issues", "", ...p.alerts.slice(0, 10).map((a) => `- ${a.at.slice(11, 16)} UTC ${a.message}`), "");
  if (p.lastError) out.push(`**Last error:** ${esc(p.lastError)}`);
  else if (p.lastRefreshAt) out.push(`Refreshed ${p.lastRefreshAt.slice(11, 16)} UTC.`);
  return out.join("\n");
}
