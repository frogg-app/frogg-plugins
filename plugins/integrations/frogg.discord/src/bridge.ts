// Frogg -> Discord, for agents started from Discord only: a thread with a status message edited in
// place, a short finished message, and permission requests with buttons. Other agents are never
// mirrored. Nothing here mentions anyone: a reply in a thread already notifies the people in it.
import { randomBytes } from "node:crypto";
import {
  ActivityType,
  ChannelType,
  type Client,
  type MessageCreateOptions,
  type MessageEditOptions,
  type ThreadAutoArchiveDuration,
} from "discord.js";
import type {
  PluginAgentEvent,
  PluginAgentSummary,
  PluginAttentionEvent,
  PluginContext,
  PluginDiffStat,
  PluginDisposable,
  PluginPermissionRequest,
  PluginPermissionResolved,
} from "@frogg/plugin-api";
import type { DiscordConfig } from "./config.ts";
import { remoteControlEnabled } from "./access.ts";
import { KeyedDebouncer } from "./debounce.ts";
import {
  finalAnswer,
  ORIGIN_LABEL,
  permissionMessage,
  presenceText,
  resolvedPermissionContent,
  statusEmbed,
  threadName,
  type OutgoingMessage,
} from "./format.ts";
import type { AgentThread, StateStore } from "./state.ts";

const UNKNOWN_MESSAGE = 10008;
const UNKNOWN_CHANNEL = 10003;

export function toPayload(m: OutgoingMessage): MessageCreateOptions & MessageEditOptions {
  return {
    content: m.content,
    ...(m.embeds ? { embeds: m.embeds } : {}),
    ...(m.components ? { components: m.components as MessageCreateOptions["components"] } : {}),
    ...(m.file ? { files: [{ attachment: Buffer.from(m.file.text, "utf8"), name: m.file.name }] } : {}),
    allowedMentions: { parse: [], users: m.allowedUserMentions },
  };
}

function errorCode(err: unknown): unknown {
  return typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
}

export class FroggToDiscord {
  private readonly summaries = new Map<string, PluginAgentSummary>();
  private readonly diffs = new Map<string, PluginDiffStat | null>();
  private readonly creating = new Map<string, Promise<AgentThread | null>>();
  /** Permission key -> Discord user who pressed the button, for the "Approved by" line. */
  private readonly answeredBy = new Map<string, { userId: string; always: boolean }>();
  private readonly disposables: PluginDisposable[] = [];
  private readonly statusEdits: KeyedDebouncer<string>;
  private readonly presence: KeyedDebouncer<"presence">;

  constructor(
    private readonly ctx: PluginContext,
    private readonly client: Client<true>,
    private readonly config: DiscordConfig,
    private readonly state: StateStore,
  ) {
    const onError = (what: string) => (_key: unknown, err: unknown) =>
      ctx.log.warn(`discord: ${what} failed`, { error: String(err) });
    this.statusEdits = new KeyedDebouncer<string>({
      delayMs: 2500,
      maxWaitMs: 8000,
      run: (agentId) => this.renderStatus(agentId),
      onError: onError("status edit"),
    });
    this.presence = new KeyedDebouncer<"presence">({
      delayMs: 10_000,
      maxWaitMs: 30_000,
      run: () => this.renderPresence(),
      onError: onError("presence"),
    });
  }

  async start(): Promise<void> {
    const { agents, permissions, host } = this.ctx;
    for (const agent of await agents.list()) this.summaries.set(agent.id, agent);
    // Threads mirrored for agents that weren't started from Discord (older builds did that) are
    // forgotten, so nothing more is posted in them.
    for (const [id] of this.state.allThreads()) {
      if (!this.wantsThread(this.summaries.get(id))) this.state.deleteThread(id);
    }
    this.disposables.push(agents.onEvent((e) => this.onAgentEvent(e)));
    // Forced so a Discord-started agent's thread always gets its finished message.
    this.disposables.push(agents.onAttention((e) => void this.onAttention(e), { force: true }));
    if (permissions) {
      // The host withholds these while remote control is off; list() catches up when it flips on.
      this.disposables.push(permissions.onRequest((r) => void this.onPermissionRequest(r)));
      this.disposables.push(permissions.onResolved((r) => void this.onPermissionResolved(r)));
      await this.syncPermissions();
    }
    if (host?.onRemoteControlChange) {
      this.disposables.push(host.onRemoteControlChange((on) => void this.onRemoteControlChange(on)));
    }
    // Refresh status messages for agents that already have threads (they may have changed while
    // the bot was offline).
    for (const id of this.summaries.keys()) if (this.state.thread(id)) this.statusEdits.schedule(id);
    if (this.config.presence) this.presence.schedule("presence");
  }

  stop(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
    this.statusEdits.stop();
    this.presence.stop();
  }

  threadFor(agentId: string): string | undefined {
    const t = this.state.thread(agentId);
    return t && t.homeChannelId === this.config.channelId ? t.threadId : undefined;
  }

  agentForThread(threadId: string): string | undefined {
    return this.state.agentForThread(threadId);
  }

  rememberAnswer(key: string, userId: string, always: boolean): void {
    this.answeredBy.set(key, { userId, always });
  }

  forgetAnswer(key: string): void {
    this.answeredBy.delete(key);
  }

  // -------------------------------------------------------------------------
  // Frogg events

  private wantsThread(agent: PluginAgentSummary | undefined): agent is PluginAgentSummary {
    return !!agent && agent.labels?.[ORIGIN_LABEL] === "discord";
  }

  private onAgentEvent(e: PluginAgentEvent): void {
    if (e.kind === "state" && e.agent) {
      this.summaries.set(e.agentId, e.agent);
      if (this.config.presence) this.presence.schedule("presence");
      if (this.threadFor(e.agentId)) this.statusEdits.schedule(e.agentId);
      else if (e.agent.status === "running" && this.wantsThread(e.agent)) {
        void this.ensureThread(e.agent);
      }
      return;
    }
    if (e.kind === "removed") {
      void this.onRemoved(e.agentId);
    }
  }

  private async onRemoteControlChange(enabled: boolean): Promise<void> {
    this.ctx.log.info("discord: remote control changed", { enabled });
    for (const [key, p] of this.state.allPermissions()) {
      if (!p.request) continue;
      const agent = this.summaries.get(p.agentId) ?? null;
      const m = permissionMessage({ request: p.request, agent, key, remoteControl: enabled });
      await this.editMessage(p.channelId, p.messageId, {
        content: m.content,
        components: m.components as MessageEditOptions["components"],
        allowedMentions: { parse: [] },
      }).catch((err) => this.ctx.log.debug("discord: re-rendering permission failed", { error: String(err) }));
    }
    if (enabled && this.ctx.permissions) await this.syncPermissions();
  }

  private async onAttention(e: PluginAttentionEvent): Promise<void> {
    this.summaries.set(e.agentId, e.agent);
    const thread = this.threadFor(e.agentId) ? this.state.thread(e.agentId)! : await this.ensureThreadIfWanted(e.agent);
    if (!thread) return;

    if (e.reason === "permission") {
      // With agent.permissions the request itself is posted (with buttons) by onPermissionRequest.
      if (!this.ctx.permissions) {
        await this.post(e.agentId, {
          content: `✋ **${e.agent.title ?? "Agent"}** is waiting for permission. Answer it in Frogg.`,
          allowedUserMentions: [],
        });
      }
      this.statusEdits.schedule(e.agentId);
      return;
    }

    const [diff, answer] = await Promise.all([
      this.ctx.agents.getDiffStat(e.agentId).catch(() => null),
      e.message !== null
        ? Promise.resolve(e.message)
        : this.ctx.agents.getLastAssistantMessage(e.agentId).catch(() => null),
    ]);
    this.diffs.set(e.agentId, diff);
    await this.post(e.agentId, finalAnswer({ event: e, answer, diff }));
    this.statusEdits.schedule(e.agentId);
  }

  private async onRemoved(agentId: string): Promise<void> {
    const t = this.threadFor(agentId) ? this.state.thread(agentId) : undefined;
    const summary = this.summaries.get(agentId);
    this.summaries.delete(agentId);
    if (!t) return;
    try {
      if (summary) {
        await this.editMessage(t.statusChannelId, t.statusMessageId, {
          embeds: [statusEmbed({ ...summary, status: "closed", attentionReason: null }, this.diffs.get(agentId))],
        });
      }
      const thread = await this.client.channels.fetch(t.threadId);
      if (thread?.isThread() && !thread.archived) await thread.setArchived(true, "Agent archived in Frogg");
    } catch (err) {
      this.ctx.log.debug("discord: archiving thread failed", { error: String(err) });
    }
    this.state.deleteThread(agentId);
    this.diffs.delete(agentId);
  }

  private async onPermissionRequest(r: PluginPermissionRequest): Promise<void> {
    if (this.state.findPermission(r.agentId, r.requestId)) return;
    const agent = this.summaries.get(r.agentId) ?? (await this.ctx.agents.get(r.agentId));
    if (!agent) return;
    const thread = await this.ensureThreadIfWanted(agent);
    if (!thread) return;
    const key = randomBytes(6).toString("base64url");
    const message = permissionMessage({
      request: r,
      agent,
      key,
      remoteControl: remoteControlEnabled(this.ctx.host),
    });
    const sent = await this.post(r.agentId, message);
    if (sent) {
      this.state.setPermission(key, { agentId: r.agentId, requestId: r.requestId, ...sent, request: r });
    }
    this.statusEdits.schedule(r.agentId);
  }

  private async onPermissionResolved(r: PluginPermissionResolved): Promise<void> {
    const found = this.state.findPermission(r.agentId, r.requestId);
    if (!found) return;
    const [key, p] = found;
    const by = this.answeredBy.get(key);
    this.answeredBy.delete(key);
    this.state.deletePermission(key);
    await this.closePermissionMessage(p.channelId, p.messageId, (content) =>
      resolvedPermissionContent(content, {
        behavior: r.behavior,
        by: by?.userId ?? null,
        always: by?.always ?? false,
      }),
    );
    this.statusEdits.schedule(r.agentId);
  }

  /** Posts requests that arrived while offline and closes ones answered meanwhile. */
  private async syncPermissions(): Promise<void> {
    let pending: PluginPermissionRequest[];
    try {
      pending = await this.ctx.permissions.list();
    } catch (err) {
      // Forbidden while remote control is off; onRemoteControlChange retries.
      this.ctx.log.debug("discord: listing permissions failed", { error: String(err) });
      return;
    }
    const live = new Set(pending.map((p) => `${p.agentId}\u0000${p.requestId}`));
    for (const [key, p] of this.state.allPermissions()) {
      if (live.has(`${p.agentId}\u0000${p.requestId}`)) continue;
      this.state.deletePermission(key);
      await this.closePermissionMessage(p.channelId, p.messageId, (c) =>
        `${c.replace(/^(<@\d+>\s*)+/, "")}\n-# Answered while the bot was offline.`,
      );
    }
    for (const r of pending) await this.onPermissionRequest(r);
  }

  async closePermissionMessage(
    channelId: string,
    messageId: string,
    rewrite: (content: string) => string,
  ): Promise<void> {
    try {
      const channel = await this.client.channels.fetch(channelId);
      if (!channel?.isTextBased()) return;
      const message = await channel.messages.fetch(messageId);
      await message.edit({ content: rewrite(message.content), components: [], allowedMentions: { parse: [] } });
    } catch (err) {
      this.ctx.log.debug("discord: closing permission message failed", { error: String(err) });
    }
  }

  // -------------------------------------------------------------------------
  // Threads and messages

  private ensureThreadIfWanted(agent: PluginAgentSummary): Promise<AgentThread | null> {
    if (this.threadFor(agent.id)) return Promise.resolve(this.state.thread(agent.id)!);
    if (!this.wantsThread(agent)) return Promise.resolve(null);
    return this.ensureThread(agent);
  }

  /** Creates the agent's thread (once; concurrent callers share the promise). */
  ensureThread(agent: PluginAgentSummary): Promise<AgentThread | null> {
    if (this.threadFor(agent.id)) return Promise.resolve(this.state.thread(agent.id)!);
    const inFlight = this.creating.get(agent.id);
    if (inFlight) return inFlight;
    const p = this.createThread(agent)
      .catch((err) => {
        this.ctx.log.warn("discord: creating thread failed", { agentId: agent.id, error: String(err) });
        return null;
      })
      .finally(() => this.creating.delete(agent.id));
    this.creating.set(agent.id, p);
    return p;
  }

  private async createThread(agent: PluginAgentSummary): Promise<AgentThread | null> {
    const home = await this.client.channels.fetch(this.config.channelId);
    const name = threadName(agent);
    const embeds = [statusEmbed(agent, this.diffs.get(agent.id))];
    const autoArchiveDuration = this.config.archiveMinutes as ThreadAutoArchiveDuration;
    let record: AgentThread;
    if (home?.type === ChannelType.GuildForum || home?.type === ChannelType.GuildMedia) {
      const thread = await home.threads.create({ name, autoArchiveDuration, message: { embeds } });
      // A forum post's starter message shares the thread's id.
      record = { threadId: thread.id, statusChannelId: thread.id, statusMessageId: thread.id, homeChannelId: home.id };
    } else if (home?.type === ChannelType.GuildText || home?.type === ChannelType.GuildAnnouncement) {
      const starter = await home.send({ embeds });
      const thread = await starter.startThread({ name, autoArchiveDuration });
      record = { threadId: thread.id, statusChannelId: home.id, statusMessageId: starter.id, homeChannelId: home.id };
    } else {
      this.ctx.log.warn("discord: channelId must be a text or forum channel the bot can see");
      return null;
    }
    this.state.setThread(agent.id, record);
    return record;
  }

  /** Sends into the agent's thread, reopening it if it auto-archived. */
  async post(agentId: string, message: OutgoingMessage): Promise<{ channelId: string; messageId: string } | null> {
    const t = this.state.thread(agentId);
    if (!t) return null;
    try {
      const thread = await this.client.channels.fetch(t.threadId);
      if (!thread?.isThread()) return null;
      if (thread.archived && !thread.locked) await thread.setArchived(false);
      const sent = await thread.send(toPayload(message));
      return { channelId: thread.id, messageId: sent.id };
    } catch (err) {
      if (errorCode(err) === UNKNOWN_CHANNEL) this.state.deleteThread(agentId);
      this.ctx.log.warn("discord: posting to thread failed", { agentId, error: String(err) });
      return null;
    }
  }

  private async editMessage(channelId: string, messageId: string, payload: MessageEditOptions): Promise<void> {
    const channel = await this.client.channels.fetch(channelId);
    if (!channel?.isTextBased()) return;
    await channel.messages.edit(messageId, payload);
  }

  private async renderStatus(agentId: string): Promise<void> {
    const t = this.threadFor(agentId) ? this.state.thread(agentId) : undefined;
    if (!t) return;
    const agent = (await this.ctx.agents.get(agentId)) ?? this.summaries.get(agentId);
    if (!agent) return;
    this.summaries.set(agentId, agent);
    try {
      await this.editMessage(t.statusChannelId, t.statusMessageId, {
        embeds: [statusEmbed(agent, this.diffs.get(agentId))],
      });
    } catch (err) {
      const code = errorCode(err);
      // Status message or thread deleted by hand: forget it, a new thread opens on next activity.
      if (code === UNKNOWN_MESSAGE || code === UNKNOWN_CHANNEL) this.state.deleteThread(agentId);
      else throw err;
    }
  }

  private async renderPresence(): Promise<void> {
    const text = presenceText([...this.summaries.values()]);
    this.client.user.setPresence({
      activities: [{ name: "Custom Status", state: text, type: ActivityType.Custom }],
      status: "online",
    });
  }
}
