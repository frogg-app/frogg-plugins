// frogg.zapier: daemon entry. Agent events to a catch hook, agent-triggered Zaps, optional Zap list.
import { hostname } from "node:os";
import type { PluginAgentSummary, PluginContext } from "@frogg/plugin-api";
import { listZaps, postHook, type FetchFn, type Zap } from "./api.ts";
import { agentAllowedHooks, missingConfig, parseConfig, type ZapierConfig } from "./config.ts";
import { ToolError, buildEvent, parseTrigger, type EventInput } from "./events.ts";
import { renderPanel, type Delivery } from "./panel.ts";

let stop: (() => void) | null = null;

export default async function activate(ctx: PluginContext): Promise<void> {
  let config: ZapierConfig = parseConfig(await ctx.settings.all());
  const fetchFn: FetchFn = (u, i) => fetch(u, { ...i, signal: i?.signal ?? ctx.signal });
  const refreshPanel = () => ctx.ui.refreshPanel("zapier");
  const deliveries: Delivery[] = [];
  let zaps: Zap[] | null = null;
  let zapsError: string | null = null;

  const loadZaps = async () => {
    if (!config.apiToken) { zaps = null; zapsError = null; return; }
    try { zaps = await listZaps(fetchFn, config.apiToken); zapsError = null; }
    catch (err) { zaps = null; zapsError = err instanceof Error ? err.message : String(err); }
  };

  ctx.settings.onChange(() => void ctx.settings.all().then(async (raw) => { config = parseConfig(raw); await loadZaps(); refreshPanel(); }));

  const send = async (hook: string, payload: Record<string, unknown>, by: string) => {
    const url = config.hooks.get(hook);
    if (!url) throw new ToolError(`No catch hook named "${hook}"`);
    const d: Delivery = { at: new Date().toISOString(), hook, event: String(payload.event ?? "custom"), ok: false, by };
    deliveries.unshift(d);
    deliveries.splice(30);
    try {
      const r = await postHook(fetchFn, url, payload);
      d.ok = true;
      return { delivered: true, hook, requestId: r.id };
    } catch (err) {
      d.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      refreshPanel();
    }
  };

  const event = async (e: EventInput, by: string) => {
    if (!config.eventHook) throw new ToolError("Set Event hook in the Zapier plugin settings first");
    const withMsg = config.includeMessage && e.agent && e.message === undefined
      ? { ...e, message: await ctx.agents.getLastAssistantMessage(e.agent.id).catch(() => null) } : e;
    return send(config.eventHook, buildEvent({ host: hostname(), ...withMsg }, config.includeMessage), by);
  };

  const sub = ctx.agents.onAttention((a) => {
    if (!config.eventHook || !config.eventReasons.includes(a.reason)) return;
    void (async () => {
      const diff = await ctx.agents.getDiffStat(a.agentId).catch(() => null);
      await event({ type: `agent.${a.reason}`, agent: a.agent, diff, message: a.message }, "auto");
    })().catch((err) => ctx.log.warn("zapier: event delivery failed", { error: String(err) }));
  }, { force: true });

  ctx.rpc.handle("zapier.test", async () => {
    const r = await event({ type: "test" }, "test");
    ctx.ui.notify(`Test event delivered to ${r.hook}`, "success");
    return r;
  });
  ctx.rpc.handle("zapier.verify", async () => {
    await loadZaps();
    refreshPanel();
    if (zapsError) throw new Error(zapsError);
    if (!zaps) throw new Error("No Workflow API token set");
    ctx.ui.notify(`Token OK: ${zaps.length} Zap(s)`, "success");
    return { zaps: zaps.length };
  });
  ctx.rpc.handle("zapier.send-session", async (params) => {
    const agentId = (params as { agentId?: string } | null)?.agentId;
    if (!agentId) throw new ToolError("Open this from an agent session");
    const agent: PluginAgentSummary | null = await ctx.agents.get(agentId);
    if (!agent) throw new ToolError("Unknown agent");
    const diff = await ctx.agents.getDiffStat(agentId).catch(() => null);
    const r = await event({ type: "session.summary", agent, diff }, "you");
    ctx.ui.notify(`Session summary sent to ${r.hook}`, "success");
    return r;
  });

  const tool = (id: string, fn: (params: unknown, agentId: string | undefined) => Promise<unknown>) =>
    ctx.rpc.handle(`tool.${id}`, async (params, rc) => fn(params, rc.agentId));

  tool("webhook_list", async () => ({ hooks: agentAllowedHooks(config), agentTriggers: config.agentTriggers }));
  tool("webhook_trigger", async (p, agentId) => {
    const t = parseTrigger(p, agentAllowedHooks(config));
    return send(t.hook, t.payload, agentId ? `agent ${agentId.slice(0, 8)}` : "agent");
  });
  tool("zaps", async () => {
    const list = await listZaps(fetchFn, config.apiToken);
    return { zaps: list.map((z) => ({ id: z.id, title: z.title, enabled: z.is_enabled, lastSuccess: z.last_successful_run_date ?? null })) };
  });

  ctx.rpc.handle("panel.zapier.render", async () => ({
    kind: "markdown",
    markdown: renderPanel({
      missing: missingConfig(config), hookErrors: config.hookErrors, hooks: [...config.hooks.keys()],
      eventHook: config.eventHook, agentHooks: agentAllowedHooks(config), deliveries, zaps, zapsError,
    }),
  }));

  void loadZaps().then(refreshPanel);
  stop = () => sub.dispose();
  ctx.signal.addEventListener("abort", () => stop?.(), { once: true });
  ctx.log.info("zapier: activated", { hooks: config.hooks.size, missing: missingConfig(config) });
}

export async function deactivate(): Promise<void> {
  stop?.();
  stop = null;
}
