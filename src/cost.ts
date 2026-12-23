import type { Detection } from './detect.js';
import type { Features, Plan, Rate, Service } from './types.js';

/** Behaviour of one monthly active user. Every number here is an assumption the user can override. */
export interface Profile {
  sessions: number;        // visits per user per month
  pageViews: number;       // per session
  apiCalls: number;        // backend/database calls per session
  assets: number;          // static requests per page view
  pageMb: number;          // transfer per page view
  apiKb: number;           // response size per API call
  dbMbPerUser: number;     // database rows stored per user
  fileMbPerUser: number;   // uploads stored per user
  aiCalls: number;         // AI requests per session
  tokensIn: number;        // per AI request
  tokensOut: number;       // per AI request
  emails: number;          // per user per month
  sms: number;             // per user per month
  realtime: number;        // realtime messages per session
  cpuMs: number;           // CPU time per function call
  reads: number;           // document reads per API call
  writes: number;          // document writes per API call
  redis: number;           // Redis commands per API call
  maps: number;            // map loads per session
  searches: number;        // search queries per session
}

export type Intensity = 'light' | 'typical' | 'heavy';

export const PROFILES: Record<Intensity, Profile> = {
  light: { sessions: 4, pageViews: 4, apiCalls: 8, assets: 12, pageMb: 0.3, apiKb: 2, dbMbPerUser: 0.05, fileMbPerUser: 0.5, aiCalls: 1, tokensIn: 800, tokensOut: 300, emails: 1, sms: 0.1, realtime: 5, cpuMs: 20, reads: 2, writes: 0.3, redis: 1, maps: 0.5, searches: 1 },
  typical: { sessions: 12, pageViews: 6, apiCalls: 15, assets: 15, pageMb: 0.5, apiKb: 5, dbMbPerUser: 0.2, fileMbPerUser: 2, aiCalls: 3, tokensIn: 1500, tokensOut: 500, emails: 3, sms: 0.3, realtime: 20, cpuMs: 50, reads: 3, writes: 0.5, redis: 2, maps: 1, searches: 3 },
  heavy: { sessions: 30, pageViews: 10, apiCalls: 30, assets: 20, pageMb: 1, apiKb: 15, dbMbPerUser: 1, fileMbPerUser: 10, aiCalls: 8, tokensIn: 4000, tokensOut: 1000, emails: 8, sms: 1, realtime: 60, cpuMs: 120, reads: 5, writes: 1, redis: 3, maps: 2, searches: 8 },
};

export type Usage = Record<string, number>;

export function baseUsage(users: number, p: Profile): Usage {
  const sessions = users * p.sessions;
  const pageViews = sessions * p.pageViews;
  const apiCalls = sessions * p.apiCalls;
  const llmCalls = sessions * p.aiCalls;
  // A serverless database sleeps after ~5 idle minutes; each visit keeps it awake for about 10.
  const awakeShare = 1 - Math.exp(-(sessions * 10) / 43800);
  return {
    mau: users,
    sessions,
    page_views: pageViews,
    api_calls: apiCalls,
    edge_requests: pageViews * p.assets + apiCalls,
    bandwidth_gb: (pageViews * p.pageMb + (apiCalls * p.apiKb) / 1024) / 1024,
    cpu_ms: apiCalls * p.cpuMs,
    cpu_hours: (apiCalls * p.cpuMs) / 3.6e6,
    db_gb: 0.03 + (users * p.dbMbPerUser) / 1024,
    db_egress_gb: (apiCalls * p.apiKb) / 1024 / 1024,
    storage_gb: (users * p.fileMbPerUser) / 1024,
    storage_egress_gb: (sessions * p.pageMb) / 1024,
    reads: apiCalls * p.reads,
    writes: apiCalls * p.writes,
    realtime_messages: sessions * p.realtime,
    redis_commands: apiCalls * p.redis,
    emails: users * p.emails,
    sms: users * p.sms,
    map_loads: sessions * p.maps,
    searches: sessions * p.searches,
    llm_calls: llmCalls,
    tokens_in: llmCalls * p.tokensIn,
    tokens_out: llmCalls * p.tokensOut,
    cu_hours: 730 * awakeShare * Math.max(0.25, users / 40000),
  };
}

/** The slice of usage one service bills for, given what the code actually uses. */
export function serviceUsage(id: string, b: Usage, f: Features, shareOf: (cat: string) => number): Usage {
  const fn = f.serverRoutes || f.ssr ? b.api_calls + (f.ssr ? b.page_views : 0) : 0;
  switch (id) {
    case 'vercel':
      return { edge_requests: b.edge_requests, bandwidth_gb: b.bandwidth_gb, fn_invocations: fn, cpu_hours: fn ? b.cpu_hours : 0 };
    case 'netlify':
      return { credits: b.bandwidth_gb * 20 + (b.edge_requests / 10000) * 2 + ((fn * 0.25) / 3600) * 10 };
    case 'cloudflare':
      return {
        fn_invocations: f.cfWorker ? b.api_calls : 0, cpu_ms: f.cfWorker ? b.cpu_ms : 0,
        reads: f.cfD1 ? b.reads * 20 : 0, writes: f.cfD1 ? b.writes : 0, storage_gb: f.cfR2 ? b.storage_gb : 0,
      };
    case 'supabase':
      return {
        mau: f.supabaseAuth ? b.mau : 0, db_gb: b.db_gb,
        db_egress_gb: b.db_egress_gb + (f.supabaseStorage ? b.storage_egress_gb : 0),
        storage_gb: f.supabaseStorage ? b.storage_gb : 0,
        fn_invocations: f.supabaseFunctions ? b.api_calls * 0.3 : 0,
        realtime_messages: f.supabaseRealtime ? b.realtime_messages : 0,
      };
    case 'firebase':
      return {
        mau: f.firebaseAuth ? b.mau : 0, reads: f.firestore ? b.reads : 0, writes: f.firestore ? b.writes : 0,
        fn_invocations: f.firebaseFunctions ? b.api_calls * 0.3 : 0,
        storage_egress_gb: f.firebaseStorage ? b.storage_egress_gb : 0,
        storage_gb: f.firebaseStorage ? b.storage_gb : 0,
        bandwidth_gb: f.firebaseHosting ? b.bandwidth_gb : 0,
      };
    case 'neon': return { cu_hours: b.cu_hours, db_gb: b.db_gb, db_egress_gb: b.db_egress_gb };
    case 'upstash-redis': return { redis_commands: b.redis_commands };
    case 'clerk': return { mau: b.mau };
    case 'expo-eas': return { update_mau: f.expoUpdates ? b.mau : 0 };
    case 'resend': case 'sendgrid': case 'postmark': return { emails: b.emails * shareOf('email') };
    case 'twilio': return { sms: b.sms };
    case 'google-maps': case 'mapbox': return { map_loads: b.map_loads * shareOf('maps') };
    case 'algolia': return { searches: b.searches };
    default: return {};
  }
}

function graduated(from: number, to: number, rate: Rate): number {
  if (typeof rate === 'number') return (to - from) * rate;
  let cost = 0;
  let lo = from;
  for (const band of rate) {
    const hi = band.upTo === null ? to : Math.min(to, band.upTo);
    if (hi > lo) { cost += (hi - lo) * band.usd; lo = hi; }
    if (lo >= to) break;
  }
  return cost;
}

export interface PlanCost {
  plan: Plan;
  usd: number;
  /** Metric that this plan cannot serve at all (hard cap with no overage). */
  blockedBy?: string;
  /** Metrics over the allowance whose overage price is not published. */
  unpriced: string[];
  parts: { metric: string; usd: number }[];
}

export function planCost(plan: Plan, usage: Usage): PlanCost {
  const parts: { metric: string; usd: number }[] = [];
  const unpriced: string[] = [];
  let metered = 0;
  let flat = 0;
  let blockedBy: string | undefined;
  for (const [metric, u] of Object.entries(usage)) {
    if (!(u > 0)) continue;
    let inc = plan.included[metric];
    const tiers = plan.flat?.[metric];
    if (tiers) {
      const tier = tiers.find((t) => u <= t.upTo);
      if (tier) { if (tier.usd) { flat += tier.usd; parts.push({ metric, usd: tier.usd }); } continue; }
      inc = tiers[tiers.length - 1].upTo;
      flat += tiers[tiers.length - 1].usd;
    }
    const rate = plan.overage[metric];
    if (inc === undefined && rate === undefined) continue; // the service does not bill this
    inc ??= 0;
    if (u <= inc) continue;
    if (rate === undefined) {
      if (plan.hardCap) blockedBy ??= metric; else unpriced.push(metric);
      continue;
    }
    const c = graduated(inc, u, rate);
    metered += c;
    parts.push({ metric, usd: c });
  }
  const usd = plan.monthlyUsd + flat + Math.max(0, metered - (plan.creditUsd ?? 0));
  return { plan, usd, blockedBy, unpriced, parts: parts.sort((a, b) => b.usd - a.usd) };
}

export interface ServiceCost {
  id: string;
  name: string;
  /** null when no published plan covers this usage. */
  usd: number | null;
  plan?: string;
  top?: string;
  note?: string;
}

export function pickPlan(svc: Service, usage: Usage, forced?: string): PlanCost | null {
  const plans = (svc.plans ?? []).filter((p) => !forced || p.id === forced);
  const costs = plans.map((p) => planCost(p, usage)).filter((c) => !c.blockedBy);
  if (!costs.length) return null;
  return costs.reduce((a, b) => (b.usd < a.usd ? b : a));
}

export interface EstimateOptions {
  plans?: Record<string, string>;
  models?: Record<string, string>;
}

export function aiModelFor(svc: Service, det: Detection, opts: EstimateOptions): { ids: string[]; assumed: boolean } {
  const forced = opts.models?.[svc.id];
  if (forced && svc.models?.some((m) => m.id === forced)) return { ids: [forced], assumed: false };
  const found = det.models[svc.id];
  if (found?.length) return { ids: found, assumed: false };
  return { ids: svc.defaultModel ? [svc.defaultModel] : [], assumed: true };
}

export function estimate(
  users: number, profile: Profile, det: Detection, catalog: Service[], opts: EstimateOptions = {},
): ServiceCost[] {
  const b = baseUsage(users, profile);
  const present = det.services.map((d) => catalog.find((s) => s.id === d.id)).filter((s): s is Service => !!s);
  const count = (cat: string) => present.filter((s) => s.category === cat && (s.plans || s.models)).length;
  const shareOf = (cat: string) => 1 / Math.max(1, count(cat));
  const out: ServiceCost[] = [];
  for (const svc of present) {
    if (svc.models) {
      const { ids, assumed } = aiModelFor(svc, det, opts);
      const models = ids.map((id) => svc.models!.find((m) => m.id === id)).filter((m) => !!m);
      if (!models.length) { out.push({ id: svc.id, name: svc.name, usd: null, note: 'no priced model matched' }); continue; }
      const share = shareOf('ai');
      const per = models.reduce((s, m) => s + (b.tokens_in * m!.inUsd + b.tokens_out * m!.outUsd) / 1e6, 0) / models.length;
      out.push({ id: svc.id, name: svc.name, usd: per * share, plan: ids.join(', '), note: !assumed ? undefined : det.unpricedModels[svc.id]?.length
        ? `the code names models with no published price here (${det.unpricedModels[svc.id].join(', ')}); priced as ${ids.join(', ')}`
        : `no model name found in the code; priced as ${ids.join(', ')}` });
      continue;
    }
    if (!svc.plans) { out.push({ id: svc.id, name: svc.name, usd: null, note: svc.feeNote ?? 'not priced in this version' }); continue; }
    const usage = serviceUsage(svc.id, b, det.features, shareOf);
    const best = pickPlan(svc, usage, opts.plans?.[svc.id]);
    if (!best) { out.push({ id: svc.id, name: svc.name, usd: null, note: 'over every published plan' }); continue; }
    out.push({
      id: svc.id, name: svc.name, usd: best.usd, plan: best.plan.name, top: best.parts[0]?.metric,
      note: best.unpriced.length ? `overage price not published for ${best.unpriced.join(', ')}` : undefined,
    });
  }
  return out;
}

/** Smallest user count (typical use) at which the free plan stops being enough. */
export function freeTierCliff(svc: Service, det: Detection, catalog: Service[]): { users: number; metric: string } | null {
  const free = svc.plans?.[0];
  if (!free || free.monthlyUsd !== 0 || (svc.plans?.length ?? 0) < 2) return null;
  const present = det.services.map((d) => catalog.find((s) => s.id === d.id)).filter((s): s is Service => !!s);
  const shareOf = (cat: string) => 1 / Math.max(1, present.filter((s) => s.category === cat).length);
  const over = (users: number): string | null => {
    const u = serviceUsage(svc.id, baseUsage(users, PROFILES.typical), det.features, shareOf);
    const c = planCost(free, u);
    return c.blockedBy ?? (c.usd > 0 ? c.parts[0]?.metric ?? null : null) ?? c.unpriced[0] ?? null;
  };
  let lo = 1, hi = 1e8;
  if (!over(hi)) return null;
  if (over(lo)) return { users: 1, metric: over(lo)! };
  while (hi / lo > 1.02) {
    const mid = Math.sqrt(lo * hi);
    if (over(mid)) hi = mid; else lo = mid;
  }
  return { users: Math.round(hi), metric: over(hi)! };
}
