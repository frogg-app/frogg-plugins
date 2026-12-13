// The Linear panel: the key owner's open assigned issues.
import type { IssueSummary } from "./api.ts";

export interface PanelInput {
  missing: string[];
  viewer: { name: string; org: string } | null;
  keyOk: boolean | null;
  issues: IssueSummary[];
  lastError: string | null;
  lastRefreshAt: string | null;
}

export const PRIORITY = ["", "Urgent", "High", "Medium", "Low"];
const esc = (s: string) => s.replace(/([\\`*_[\]<>|])/g, "\\$1");

export function issueLine(i: IssueSummary): string {
  const pr = PRIORITY[i.priority] ? ` · ${PRIORITY[i.priority]}` : "";
  return `- [${i.identifier}](${i.url}) ${esc(i.title)} — _${esc(i.state.name)}_${pr}`;
}

export function renderPanel(p: PanelInput): string {
  if (p.missing.length)
    return `**Not configured.** Open this plugin's **Settings** and set: ${p.missing.join(", ")}.\n\nThe README lists the key and scopes needed.`;
  const out: string[] = [];
  if (p.keyOk === false) out.push("**API key rejected.** Check it under Settings, then run **Linear: check API key**.", "");
  if (p.viewer) out.push(`Signed in as **${esc(p.viewer.name)}** (${esc(p.viewer.org)})`, "");
  out.push("### Assigned to me", "");
  if (!p.issues.length) out.push("No open issues.");
  else out.push(...p.issues.map(issueLine));
  out.push("");
  if (p.lastError) out.push(`**Last error:** ${esc(p.lastError)}`);
  else if (p.lastRefreshAt) out.push(`Refreshed ${p.lastRefreshAt.slice(11, 16)} UTC.`);
  return out.join("\n");
}
