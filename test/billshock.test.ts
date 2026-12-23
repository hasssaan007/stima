import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { analyse, loadCatalog } from '../src/cli.js';
import { pickPlan, planCost } from '../src/cost.js';

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'billshock-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
const pkg = (deps: string[]) => JSON.stringify({ dependencies: Object.fromEntries(deps.map((d) => [d, '1.0.0'])) });
const CHAT = `import OpenAI from 'openai';
const openai = new OpenAI();
export async function POST(req: Request) {
  const { prompt } = await req.json();
  const r = await openai.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }] });
  return Response.json(r);
}`;
const open = (dir: string) => analyse(dir).findings.filter((f) => f.rule === 'open-paid-endpoint');

test('an AI route with no login is critical and priced', () => {
  const r = analyse(project({ 'package.json': pkg(['next', 'openai']), 'app/api/chat/route.ts': CHAT }));
  const f = r.findings.find((x) => x.rule === 'open-paid-endpoint');
  assert.equal(f?.severity, 'critical');
  assert.equal(f?.file, 'app/api/chat/route.ts');
  assert.equal(f?.line, 5);
  // 1,500 in at $0.15 and 800 out at $0.60 per million, 36,000 calls an hour.
  assert.ok(Math.abs(f!.drainPerHourUsd! - ((1500 * 0.15 + 800 * 0.6) / 1e6) * 36000) < 1e-9);
  assert.deepEqual(r.services.map((s) => s.detected.id), ['vercel', 'openai']);
  assert.equal(r.services[0].detected.assumed, true);
  assert.ok(r.findings.some((x) => x.rule === 'no-output-cap'));
});

test('a login check and a limit inside called helpers clear the route', () => {
  const dir = project({
    'package.json': pkg(['next', 'openai']),
    'lib/guard.ts': `import { createClient } from './db';
export async function gate() { const { data } = await createClient().auth.getUser(); return data.user; }
export async function allow(id: string) { return rateLimit(id, 10); }
function rateLimit(id: string, n: number) { return true; }`,
    'lib/db.ts': 'export function createClient(): any { return {}; }',
    'app/api/chat/route.ts': `import { gate, allow } from '@/lib/guard';\n` + CHAT.replace('const { prompt }', 'const u = await gate(); if (!u || !(await allow(u.id))) return new Response(null, { status: 401 });\n  const { prompt }'),
  });
  assert.equal(open(dir).length, 0);
});

test('a helper file that merely contains an auth check does not protect a route that never calls it', () => {
  const dir = project({
    'package.json': pkg(['next', 'openai']),
    'lib/guard.ts': `export async function gate(c: any) { return (await c.auth.getUser()).data.user; }
export const clean = (s: string) => s.trim();`,
    'app/api/chat/route.ts': `import { clean } from '@/lib/guard';\n` + CHAT.replace('content: prompt', 'content: clean(prompt)'),
  });
  assert.equal(open(dir)[0]?.severity, 'critical');
});

test('a comment about rate limits is not a rate limit', () => {
  const dir = project({
    'package.json': pkg(['next', 'openai']),
    'app/api/chat/route.ts': `import { auth } from './auth';\n// TODO add a rateLimit() here\n` + CHAT.replace('const { prompt }', 'const s = await auth(); if (!s) return new Response(null, { status: 401 });\n  const { prompt }'),
    'app/api/chat/auth.ts': 'export async function auth() { return getServerSession(); }\nfunction getServerSession() { return null; }',
  });
  const f = open(dir);
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'medium');
  assert.match(f[0].title, /no usage limit/);
});

test('a secret under a public prefix is flagged and its value never appears in the output', () => {
  const dir = project({ 'package.json': pkg(['vite', 'react']), '.env': 'VITE_OPENAI_API_KEY=sk-live-do-not-print\nVITE_SUPABASE_ANON_KEY=ok\n' });
  const r = analyse(dir);
  const f = r.findings.filter((x) => x.rule === 'secret-in-client');
  assert.equal(f.length, 1);
  assert.match(f[0].title, /VITE_OPENAI_API_KEY/);
  assert.ok(!JSON.stringify(r).includes('sk-live-do-not-print'));
});

test('a paid call in app code that runs on the device is critical', () => {
  const dir = project({
    'package.json': pkg(['expo', 'react-native']),
    'src/ai.ts': "export const ask = (q: string) => fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', body: q });",
  });
  assert.equal(analyse(dir).findings[0]?.rule, 'paid-call-in-client');
});

test('a scheduled job protected by a secret is not reported', () => {
  const dir = project({
    'package.json': pkg(['next', 'openai']),
    'app/api/cron/route.ts': CHAT.replace('const { prompt }', "if (req.headers.get('x-cron') !== process.env.CRON_SECRET) return new Response(null, { status: 401 });\n  const { prompt }"),
  });
  assert.equal(open(dir).length, 0);
});

test('plan maths: allowances, graduated bands, credits and hard caps', () => {
  const cat = loadCatalog().services;
  const supabase = cat.find((s) => s.id === 'supabase')!;
  assert.equal(pickPlan(supabase, { mau: 100, db_gb: 0.1 })!.usd, 0);
  const pro = pickPlan(supabase, { mau: 150000, db_gb: 10 })!;
  assert.equal(pro.plan.id, 'pro');
  assert.ok(Math.abs(pro.usd - (25 + 50000 * 0.00325 + 2 * 0.125)) < 1e-9);
  assert.equal(planCost(supabase.plans![0], { mau: 150000 }).blockedBy, 'mau');
  const clerk = cat.find((s) => s.id === 'clerk')!;
  assert.ok(Math.abs(pickPlan(clerk, { mau: 150000 })!.usd - (25 + 50000 * 0.02 + 50000 * 0.018)) < 1e-9);
  const vercel = cat.find((s) => s.id === 'vercel')!.plans![1];
  // $20 plan, $20 flat CDN tier, and $6 of function calls absorbed by the $20 credit.
  assert.equal(planCost(vercel, { edge_requests: 5e6, fn_invocations: 1e7 }).usd, 40);
});

test('costs rise with users and the free plan limit is found', () => {
  const r = analyse(project({ 'package.json': pkg(['next', '@supabase/supabase-js', 'openai']), 'app/api/chat/route.ts': CHAT }));
  const totals = r.costs.typical.map((row) => row.reduce((s, c) => s + (c.usd ?? 0), 0));
  for (let i = 1; i < totals.length; i++) assert.ok(totals[i] > totals[i - 1]);
  assert.ok(r.cliffs.some((c) => c.name === 'Vercel' && c.users > 100 && c.users < 100000));
  for (const k of [0, 1, 2, 3]) assert.ok(r.costs.light[k][0].usd! <= r.costs.heavy[k][0].usd!);
});
