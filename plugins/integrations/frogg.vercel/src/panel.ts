// The Vercel panel: recent deployments, deploys run from Frogg, failure alerts.
import { deploymentState, type Deployment } from "./api.ts";
import type { DeployRecord } from "./deploy.ts";

export interface PanelInput {
  missing: string[];
  tokenOk: boolean | null;
  account: string | null;
  deployments: Deployment[];
  deploys: DeployRecord[];
  alerts: { at: string; message: string }[];
  lastError: string | null;
  lastRefreshAt: string | null;
}

const ICON: Record<string, string> = { READY: "✓", ERROR: "✗", CANCELED: "⊘", BUILDING: "…", QUEUED: "…", INITIALIZING: "…" };
const hhmm = (iso: string) => `${iso.slice(11, 16)} UTC`;

export function renderPanel(p: PanelInput): string {
  if (p.missing.length)
    return `**Not configured.** Open this plugin's **Settings** and set: ${p.missing.join(", ")}.\n\nThe README says which token to create and how to scope it.`;
  const out: string[] = [];
  if (p.tokenOk === false) out.push("**Access token rejected.** Check it under Settings, then run **Vercel: check access token**.", "");
  if (p.account) out.push(`Signed in as **${p.account}**.`, "");

  out.push("### Deployments", "");
  if (!p.deployments.length) out.push("None yet.", "");
  for (const d of p.deployments.slice(0, 12)) {
    const s = deploymentState(d);
    const branch = d.meta?.githubCommitRef ? ` \`${d.meta.githubCommitRef}\`` : "";
    const link = d.url ? ` [${d.url}](https://${d.url})` : "";
    out.push(`- ${ICON[s] ?? "?"} **${d.name}** ${d.target ?? "preview"}${branch}${link} · ${s} · ${hhmm(new Date(d.created).toISOString())}`);
  }
  out.push("");

  if (p.deploys.length) {
    out.push("### Deploys from Frogg", "");
    for (const d of p.deploys.slice(0, 8))
      out.push(`- ${d.status === "success" ? "✓" : d.status === "failed" ? "✗" : "…"} **${d.target}** ${d.production ? "production" : "preview"} ${d.url ? `[${d.url}](${d.url})` : ""}${d.error ? ` — ${d.error}` : ""} · ${hhmm(d.at)}`);
    out.push("");
  }
  if (p.alerts.length) out.push("### Alerts", "", ...p.alerts.slice(0, 10).map((a) => `- ${hhmm(a.at)} ${a.message}`), "");
  if (p.lastError) out.push(`**Last error:** ${p.lastError}`);
  else if (p.lastRefreshAt) out.push(`Refreshed ${hhmm(p.lastRefreshAt)}.`);
  return out.join("\n");
}

/** Deployments that newly reached ERROR since the last poll. Seeds `seen` on first call without alerting. */
export function newFailures(deployments: Deployment[], seen: Set<string>, first: boolean): Deployment[] {
  const failed: Deployment[] = [];
  for (const d of deployments) {
    if (deploymentState(d) !== "ERROR" || seen.has(d.uid)) continue;
    seen.add(d.uid);
    if (!first) failed.push(d);
  }
  return failed;
}
