// Markdown for the Jira panel.
export interface PanelState {
  missing: string[];
  user: string | null;
  issues: { key: string; summary: string; status: string | null; url: string | null }[];
  lastError: string | null;
  lastRefreshAt: string | null;
}

const esc = (s: string) => s.replace(/[\\|*_`[\]<>]/g, (c) => `\\${c}`);

export function renderPanel(s: PanelState): string {
  if (s.missing.length) return `**Jira is not set up.** Set ${s.missing.join(", ")} in Plugins → Jira → Settings.`;
  const out: string[] = [];
  if (s.user) out.push(`Signed in as **${esc(s.user)}**`);
  if (s.lastError) out.push(`> ⚠️ ${esc(s.lastError)}`);
  out.push("### My open issues");
  if (!s.issues.length) out.push(s.lastRefreshAt ? "_Nothing assigned._" : "_Loading…_");
  else {
    out.push("| Issue | Summary | Status |", "|---|---|---|");
    for (const i of s.issues) out.push(`| ${i.url ? `[${i.key}](${i.url})` : i.key} | ${esc(i.summary)} | ${esc(i.status ?? "")} |`);
  }
  if (s.lastRefreshAt) out.push(`\n_Updated ${s.lastRefreshAt.slice(0, 16).replace("T", " ")} UTC_`);
  return out.join("\n\n").replace(/\n\n(\|)/g, "\n$1");
}
