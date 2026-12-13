// frogg.slack: daemon entry. Agent status notifications and allowlisted channel tools.
import type { PluginContext } from "@frogg/plugin-api";
import { SlackApi, SlackError, type Channel } from "./api.ts";
import { isChannelId, missingConfig, parseConfig, type SlackConfig } from "./config.ts";
import {
  ToolError, escapeMrkdwn, formatStatus, parsePost, parseRead, parseReact, resolveAllowed, shouldNotify, simplifyMessages, truncate,
} from "./tools.ts";

let stop: (() => void) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: SlackConfig = parseConfig(await ctx.settings.all());
  const api = new SlackApi({ token: () => config.botToken, fetch: (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal }) });
  const refreshPanel = () => ctx.ui.refreshPanel("slack");

  let identity: { team: string; user: string } | null = null;
  let lastError: string | null = null;
  const sent: { at: string; channel: string; text: string }[] = [];
  let channelCache: { at: number; list: Channel[] } | null = null;

  ctx.settings.onChange(() => void ctx.settings.all().then((raw) => { config = parseConfig(raw); channelCache = null; refreshPanel(); }));

  const requireReady = () => {
    const missing = missingConfig(config);
    if (missing.length) throw new Error(`Set ${missing.join(" and ")} in the Slack plugin settings first`);
  };

  /** Channels visible to the bot, cached briefly. Private channels only with groups:read. */
  const channels = async (): Promise<Channel[]> => {
    if (channelCache && Date.now() - channelCache.at < 60_000) return channelCache.list;
    let list: Channel[];
    try { list = await api.channels("public_channel,private_channel"); }
    catch (err) {
      if (!(err instanceof SlackError && err.code === "missing_scope")) throw err;
      list = await api.channels("public_channel");
    }
    channelCache = { at: Date.now(), list };
    return list;
  };

  const resolveChannel = async (c: string): Promise<string> => {
    if (isChannelId(c)) return c;
    const ch = (await channels()).find((x) => x.name.toLowerCase() === c);
    if (!ch) throw new Error(`Slack channel ${c} not found or not visible to the bot`);
    return ch.id;
  };

  const record = (channel: string, text: string) => {
    sent.unshift({ at: new Date().toISOString(), channel, text: truncate(text, 80) });
    sent.splice(20);
    refreshPanel();
  };

  const notify = async (text: string) => {
    requireReady();
    if (!config.notifyChannel) throw new Error("Set Notification channel in the Slack plugin settings first");
    const r = await api.post(await resolveChannel(config.notifyChannel), text);
    record(config.notifyChannel, text);
    return r;
  };

  const attention = ctx.agents.onAttention((e) => {
    if (!config.notifyChannel || missingConfig(config).length) return;
    if (!shouldNotify(e.reason, config.notifyOn)) return;
    if (e.clientActive && !config.notifyWhileActive) return;
    const text = formatStatus({
      reason: e.reason,
      title: e.agent.title || e.agent.cwd.split("/").pop() || e.agentId,
      branch: e.agent.branch,
      prUrl: e.agent.prUrl,
      message: config.includeMessage && e.reason !== "permission" ? e.message : null,
    });
    notify(text).then(() => { lastError = null; }, (err) => {
      lastError = err instanceof Error ? err.message : String(err);
      ctx.log.warn("slack: notification failed", { error: lastError });
      refreshPanel();
    });
  }, { force: true });

  // Commands
  ctx.rpc.handle("slack.verify", async () => {
    requireReady();
    try {
      const a = await api.authTest();
      identity = { team: a.team, user: a.user };
      lastError = null;
      ctx.ui.notify(`Slack: connected to ${a.team} as @${a.user}`, "success");
      return { team: a.team, user: a.user, url: a.url };
    } catch (err) {
      identity = null;
      lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      refreshPanel();
    }
  });
  ctx.rpc.handle("slack.test-notification", async () => {
    const r = await notify(":frog: Test notification from Frogg");
    ctx.ui.notify("Slack: test message sent", "success");
    return r;
  });
  ctx.rpc.handle("slack.share-summary", async (params) => {
    const agentId = (params as { agentId?: string } | null)?.agentId;
    if (!agentId) throw new Error("Open this from an agent session");
    const a = await ctx.agents.get(agentId);
    if (!a) throw new Error("Unknown agent");
    const last = await ctx.agents.getLastAssistantMessage(agentId);
    const diff = await ctx.agents.getDiffStat(agentId).catch(() => null);
    let text = `:frog: *${escapeMrkdwn(truncate(a.title || a.cwd, 120))}*`;
    if (a.branch) text += `  \`${escapeMrkdwn(a.branch)}\``;
    if (diff) text += `  +${diff.additions}/−${diff.deletions}`;
    if (a.prUrl) text += `  <${a.prUrl}|PR>`;
    if (last) text += "\n" + escapeMrkdwn(truncate(last.trim(), 2500));
    const r = await notify(text);
    ctx.ui.notify("Slack: summary posted", "success");
    return r;
  });

  // Agent tools
  const allowed = async (requested: string) => resolveAllowed(requested, config.agentChannels, await channels());
  const tool = (id: string, fn: (params: unknown) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params) => {
      requireReady();
      return fn(params);
    });

  tool("slack_channels", async () => {
    if (!config.agentChannels.length) return { channels: [], note: "No channels are allowed for agents" };
    const list = await channels();
    return {
      channels: list.filter((c) => config.agentChannels.includes(c.id) || config.agentChannels.includes(c.name.toLowerCase()))
        .map((c) => ({ id: c.id, name: c.name, private: !!c.is_private, member: !!c.is_member })),
      posting: config.agentPosting,
    };
  });
  tool("slack_read", async (p) => {
    const a = parseRead(p);
    const ch = await allowed(a.channel);
    const msgs = a.threadTs ? await api.replies(ch.id, a.threadTs, a.limit) : await api.history(ch.id, a.limit);
    return { channel: ch.name, messages: simplifyMessages(msgs) };
  });
  tool("slack_post", async (p) => {
    if (!config.agentPosting) throw new ToolError("The host owner has not allowed agents to post (Slack settings → Let agents post).");
    const a = parsePost(p);
    const ch = await allowed(a.channel);
    const r = await api.post(ch.id, escapeMrkdwn(a.text), a.threadTs);
    record(`#${ch.name}`, a.text);
    return { channel: ch.name, ts: r.ts };
  });
  tool("slack_react", async (p) => {
    if (!config.agentPosting) throw new ToolError("The host owner has not allowed agents to post (Slack settings → Let agents post).");
    const a = parseReact(p);
    const ch = await allowed(a.channel);
    await api.react(ch.id, a.ts, a.emoji);
    return { ok: true };
  });

  ctx.rpc.handle("panel.slack.render", async () => {
    const missing = missingConfig(config);
    const lines = ["## Slack", ""];
    if (missing.length) lines.push(`**Setup needed:** ${missing.join(", ")}`, "");
    lines.push(`- Connection: ${identity ? `${identity.team} as @${identity.user}` : "not checked (run *Slack: check bot token*)"}`);
    lines.push(`- Notifications: ${config.notifyChannel && config.notifyOn !== "off" ? `${config.notifyOn} → ${config.notifyChannel}` : "off"}`);
    lines.push(`- Agent channels: ${config.agentChannels.join(", ") || "none"}${config.agentPosting ? " (read + post)" : " (read only)"}`);
    if (lastError) lines.push("", `**Last error:** ${lastError}`);
    if (sent.length) lines.push("", "### Recent posts", ...sent.map((s) => `- ${s.at.slice(11, 16)} ${s.channel}: ${s.text.replace(/\n/g, " ")}`));
    return { kind: "markdown", markdown: lines.join("\n") };
  });

  stop = () => attention.dispose();
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  ctx.log.info("slack: activated", { missing: missingConfig(config) });
}

export async function deactivate(): Promise<void> {
  stop?.();
  stop = null;
}
