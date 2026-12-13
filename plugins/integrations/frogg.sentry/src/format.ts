// Compact, agent-friendly views of Sentry issues and events.
import type { Frame, Issue, SentryEvent } from "./api.ts";

export function issueSummary(i: Issue) {
  return {
    id: i.id,
    shortId: i.shortId,
    title: i.title,
    culprit: i.culprit ?? null,
    level: i.level,
    status: i.substatus ? `${i.status}:${i.substatus}` : i.status,
    project: i.project.slug,
    events: Number(i.count),
    users: i.userCount,
    firstSeen: i.firstSeen,
    lastSeen: i.lastSeen,
    assignedTo: i.assignedTo?.email ?? i.assignedTo?.name ?? null,
    url: i.permalink,
  };
}

function frameView(f: Frame, withContext: boolean) {
  const line = f.context?.find(([n]) => n === f.lineNo)?.[1]?.trim();
  return {
    file: f.filename ?? f.absPath ?? f.module ?? "?",
    function: f.function ?? null,
    line: f.lineNo ?? null,
    inApp: f.inApp ?? false,
    ...(withContext && f.context?.length ? { context: f.context.map(([n, s]) => `${n === f.lineNo ? ">" : " "}${n} ${s}`).join("\n") } : line ? { code: line } : {}),
  };
}

/** Exceptions with the innermost frames first; in-app frames get source context. */
export function eventSummary(e: SentryEvent, maxFrames = 15) {
  const exceptions: unknown[] = [];
  let breadcrumbs: unknown[] = [];
  let request: unknown = null;
  let message: string | null = null;
  for (const entry of e.entries ?? []) {
    const d = entry.data as Record<string, any>;
    if (entry.type === "exception") {
      for (const v of (d.values ?? []) as any[]) {
        const frames: Frame[] = (v.stacktrace?.frames ?? []).slice().reverse();
        const anyInApp = frames.some((f) => f.inApp);
        let budget = maxFrames;
        const kept = frames.filter((f) => (anyInApp ? f.inApp : true) && budget-- > 0);
        exceptions.push({
          type: v.type ?? null,
          value: v.value ?? null,
          mechanism: v.mechanism?.type ?? null,
          handled: v.mechanism?.handled ?? null,
          frames: kept.map((f, i) => frameView(f, i < 3)),
          omittedFrames: frames.length - kept.length,
        });
      }
    } else if (entry.type === "breadcrumbs") {
      breadcrumbs = ((d.values ?? []) as any[]).slice(-10).map((b) => ({
        at: b.timestamp, category: b.category, level: b.level, message: b.message ?? (b.data ? JSON.stringify(b.data).slice(0, 200) : null),
      }));
    } else if (entry.type === "request") {
      request = { method: d.method ?? null, url: d.url ?? null };
    } else if (entry.type === "message") {
      message = d.formatted ?? d.message ?? null;
    }
  }
  return {
    eventId: e.eventID,
    at: e.dateCreated ?? null,
    title: e.title ?? null,
    message: message ?? e.message ?? null,
    platform: e.platform ?? null,
    release: e.release?.version ?? null,
    tags: Object.fromEntries((e.tags ?? []).slice(0, 30).map((t) => [t.key, t.value])),
    exceptions,
    request,
    breadcrumbs,
  };
}
