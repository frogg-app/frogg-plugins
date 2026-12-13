// frogg.asana: daemon entry. Poll loop, Frogg events, commands, panel and the asana_task tool.
import type { PluginContext } from "@frogg/plugin-api";
import { AsanaClient } from "./asana.ts";
import { missingConfig, parseConfig, type AsanaConfig } from "./config.ts";
import { AsanaSync } from "./sync.ts";

let stop: (() => void) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: AsanaConfig = parseConfig(await ctx.settings.all());
  const asana = new AsanaClient(() => config.accessToken, (u, i) => fetch(u, { ...i, signal: ctx.signal }));
  const sync = new AsanaSync({ ctx, asana, config: () => config, dataDir: ctx.plugin.dataDir });
  await sync.load();
  const ready = () => missingConfig(config).length === 0;
  const refresh = () => ctx.ui.refreshPanel("asana");

  let timer: NodeJS.Timeout | null = null;
  const schedule = () => {
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (ready()) void sync.sync().finally(refresh);
    }, config.pollSeconds * 1000);
    timer.unref?.();
  };
  schedule();

  ctx.settings.onChange(() => {
    void ctx.settings.all().then((raw) => {
      const before = config.accessToken;
      config = parseConfig(raw);
      if (config.accessToken !== before) sync.meGid = null;
      schedule();
      refresh();
    });
  });

  // Debounce to-do changes into one sync.
  let pending: NodeJS.Timeout | null = null;
  ctx.todos.onChange(() => {
    if (!ready() || pending) return;
    pending = setTimeout(() => {
      pending = null;
      void sync.sync().finally(refresh);
    }, 3000);
  });

  ctx.agents.onAttention(
    (e) => {
      if (!ready()) return;
      void sync
        .onAgentAttention(e.agentId, e.reason, e.message)
        .catch((err) => ctx.log.warn("asana: result post failed", { error: String(err) }))
        .finally(refresh);
    },
    { force: true },
  );
  ctx.host.onRemoteControlChange(() => refresh());

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(", ")} in the Asana plugin settings first`);
  };

  ctx.rpc.handle("asana.sync", async () => {
    requireReady();
    await sync.sync();
    ctx.ui.notify(sync.lastError ? `Asana sync failed: ${sync.lastError}` : "Asana sync finished", sync.lastError ? "error" : "success");
    refresh();
    return { ok: !sync.lastError, error: sync.lastError };
  });

  ctx.rpc.handle("asana.unlink", async () => {
    await sync.reset();
    ctx.ui.notify("Asana links cleared", "info");
    refresh();
    return { ok: true };
  });

  ctx.rpc.handle("tool.asana_task", async (params) => {
    requireReady();
    const gid = String((params as { taskGid?: unknown } | null)?.taskGid ?? "");
    if (!/^\d+$/.test(gid)) throw new Error("taskGid must be an Asana task gid");
    const task = await asana.task(gid);
    if (!task.projects?.some((p) => p.gid === config.asanaProject))
      throw new Error("That task is not in the Asana project this host syncs");
    const comments = (await asana.comments(gid)).slice(-20);
    return {
      gid: task.gid,
      name: task.name,
      notes: task.notes,
      completed: task.completed,
      url: task.permalink_url,
      comments: comments.map((c) => ({ by: c.created_by?.name ?? null, at: c.created_at, text: c.text })),
    };
  });

  ctx.rpc.handle("panel.asana.render", async () => {
    const missing = missingConfig(config);
    const lines = ["## Asana"];
    if (missing.length) lines.push(`Set ${missing.join(", ")} in the plugin settings.`);
    else {
      lines.push(`- Project: \`${config.asanaProject}\` ↔ Frogg \`${config.froggProject}\``);
      lines.push(`- Linked tasks: ${Object.keys(sync.state.links).length}`);
      lines.push(`- Last sync: ${sync.lastSyncAt ?? "never"}${sync.lastError ? ` — **error:** ${sync.lastError}` : ""}`);
      if (config.startAgents && !ctx.host.remoteControl)
        lines.push("- @frogg comments are ignored until remote control is on for this plugin.");
    }
    if (sync.notices.length) lines.push("", "### Recent", ...sync.notices.map((n) => `- ${n}`));
    return { kind: "markdown", markdown: lines.join("\n") };
  });

  stop = () => {
    if (timer) clearInterval(timer);
    if (pending) clearTimeout(pending);
  };
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  if (ready()) void sync.sync().finally(refresh);
}

export function deactivate(): void {
  stop?.();
  stop = null;
}
