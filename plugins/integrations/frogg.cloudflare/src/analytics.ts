// Zone traffic and Worker error summaries from the GraphQL Analytics API, and threshold alerts.
import type { CloudflareApi } from "./api.ts";

export interface ZoneSummary {
  zone: string;
  requests: number;
  status4xx: number;
  status5xx: number;
  bytes: number;
  threats: number;
}
export interface WorkerSummary { script: string; requests: number; errors: number }

const ZONE_QUERY = `query($zone: String!, $since: Time!, $until: Time!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    httpRequests1hGroups(limit: 100, filter: { datetime_geq: $since, datetime_lt: $until }) {
      sum { requests bytes threats responseStatusMap { edgeResponseStatus requests } }
    }
  } }
}`;

const WORKER_QUERY = `query($acct: String!, $since: Time!, $until: Time!) {
  viewer { accounts(filter: { accountTag: $acct }) {
    workersInvocationsAdaptive(limit: 100, filter: { datetime_geq: $since, datetime_lt: $until }) {
      sum { requests errors } dimensions { scriptName }
    }
  } }
}`;

type ZoneData = { viewer: { zones: { httpRequests1hGroups: { sum: { requests: number; bytes: number; threats: number; responseStatusMap: { edgeResponseStatus: number; requests: number }[] } }[] }[] } };
type WorkerData = { viewer: { accounts: { workersInvocationsAdaptive: { sum: { requests: number; errors: number }; dimensions: { scriptName: string } }[] }[] } };

function window(hours: number, now = Date.now()) {
  const until = new Date(Math.floor(now / 3_600_000) * 3_600_000);
  return { since: new Date(until.getTime() - hours * 3_600_000).toISOString(), until: until.toISOString() };
}

export function summarizeZone(zone: string, data: ZoneData): ZoneSummary {
  const s: ZoneSummary = { zone, requests: 0, status4xx: 0, status5xx: 0, bytes: 0, threats: 0 };
  for (const g of data.viewer.zones[0]?.httpRequests1hGroups ?? []) {
    s.requests += g.sum.requests; s.bytes += g.sum.bytes; s.threats += g.sum.threats;
    for (const r of g.sum.responseStatusMap) {
      if (r.edgeResponseStatus >= 500) s.status5xx += r.requests;
      else if (r.edgeResponseStatus >= 400) s.status4xx += r.requests;
    }
  }
  return s;
}

export function summarizeWorkers(data: WorkerData): WorkerSummary[] {
  const by = new Map<string, WorkerSummary>();
  for (const g of data.viewer.accounts[0]?.workersInvocationsAdaptive ?? []) {
    const k = g.dimensions.scriptName;
    const w = by.get(k) ?? { script: k, requests: 0, errors: 0 };
    w.requests += g.sum.requests; w.errors += g.sum.errors;
    by.set(k, w);
  }
  return [...by.values()].sort((a, b) => b.requests - a.requests);
}

export async function zoneSummary(api: CloudflareApi, zoneId: string, zoneName: string, hours: number, now?: number) {
  return summarizeZone(zoneName, await api.graphql<ZoneData>(ZONE_QUERY, { zone: zoneId, ...window(hours, now) }));
}

export async function workerSummary(api: CloudflareApi, acct: string, hours: number, now?: number) {
  return summarizeWorkers(await api.graphql<WorkerData>(WORKER_QUERY, { acct, ...window(hours, now) }));
}

export const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);

/** Alert message when the 5xx share crosses the threshold, else null. */
export function checkAlert(s: { name: string; requests: number; errors: number }, thresholdPct: number, minRequests: number): string | null {
  if (thresholdPct <= 0 || s.requests < Math.max(1, minRequests)) return null;
  const p = pct(s.errors, s.requests);
  return p > thresholdPct ? `${s.name}: ${p.toFixed(1)}% errors (${s.errors}/${s.requests}) in the last hour` : null;
}

export function formatBytes(n: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
