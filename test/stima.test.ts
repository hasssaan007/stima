import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { analyse, loadCatalog } from '../src/cli.js';
import { renderHtml } from '../src/html.js';
import { readEnv, writeEnvExample } from '../src/env.js';
import { scan } from '../src/files.js';
import { renderFixes } from '../src/report.js';
import { pickPlan, planCost } from '../src/cost.js';

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'stima-'));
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

test('a key in source is reported with its value masked', () => {
  const key = 'sk_live_' + 'a1B2c3D4e5F6g7H8i9J0';
  const r = analyse(project({ 'package.json': pkg(['next']), 'lib/pay.ts': `export const k = '${key}';` }));
  const f = r.findings.find((x) => x.rule === 'secret-in-source');
  assert.equal(f?.severity, 'critical');
  assert.ok(!JSON.stringify(r).includes(key));
  assert.ok(!renderHtml(r, 'demo', '0').includes(key));
});

test('code that only mentions a key header is not a leaked key', () => {
  const r = analyse(project({ 'package.json': pkg(['next']), 'lib/pem.ts': "export const strip = (p: string) => p.replace(/-----BEGIN PRIVATE KEY-----/, '');" }));
  assert.equal(r.findings.filter((x) => x.rule === 'secret-in-source').length, 0);
});

test('tables without row level security are listed, and loops that enable it are trusted', () => {
  const base = { 'package.json': pkg(['@supabase/supabase-js']) };
  const open = analyse(project({ ...base, 'supabase/migrations/1.sql': 'create table public.notes (id int);\ncreate table orders (id int);\nalter table orders enable row level security;\ncreate table private.audit (id int);' }));
  const f = open.findings.find((x) => x.rule === 'table-without-rls');
  assert.match(f!.title, /"notes"/);
  const looped = analyse(project({ ...base, 'supabase/migrations/1.sql': "create table public.notes (id int);\ndo $$ begin execute format('alter table public.%I enable row level security', 'notes'); end $$;" }));
  assert.equal(looped.findings.filter((x) => x.rule === 'table-without-rls').length, 0);
});

test('a payment webhook with no signature check is critical, a verified one is clean', () => {
  const body = "import Stripe from 'stripe';\nexport async function POST(req: Request) { const e = await req.json(); if (e.type === 'checkout.session.completed') await grant(e); return new Response('ok'); }\nasync function grant(e: any) {}";
  const bad = analyse(project({ 'package.json': pkg(['next', 'stripe']), 'app/api/webhooks/stripe/route.ts': body }));
  assert.equal(bad.findings.find((x) => x.rule === 'unsigned-webhook')?.severity, 'critical');
  const good = analyse(project({ 'package.json': pkg(['next', 'stripe']), 'app/api/webhooks/stripe/route.ts': body.replace('const e = await req.json();', "const e = stripe.webhooks.constructEvent(await req.text(), req.headers.get('stripe-signature')!, process.env.WH!);") }));
  assert.equal(good.findings.filter((x) => x.rule === 'unsigned-webhook').length, 0);
});

test('the review document carries every section and escapes what it prints', () => {
  const r = analyse(project({ 'package.json': JSON.stringify({ name: '<b>x</b>', dependencies: { next: '1', openai: '1' } }), 'app/api/chat/route.ts': CHAT }));
  const html = renderHtml(r, '<b>x</b>', '0.2.0');
  for (const s of ['In short', 'What it pays for', 'The bill', 'Who can run up the bill', 'Other issues', 'How this was made']) assert.ok(html.includes(s), s);
  assert.ok(!html.includes('<b>x</b>'));
  assert.ok(html.includes('app/api/chat/route.ts:5'));
});

test('the fix list names every finding with its file and fix, most serious first', () => {
  const r = analyse(project({ 'package.json': pkg(['next', 'openai']), 'app/api/chat/route.ts': CHAT }));
  const md = renderFixes(r, 'demo');
  assert.ok(md.startsWith('# Fixes for demo'));
  for (const f of r.findings) { assert.ok(md.includes(f.title), f.title); assert.ok(md.includes(`${f.file}:${f.line}`)); assert.ok(md.includes(f.fix)); }
  assert.ok(md.indexOf('(critical)') < md.indexOf('(low)'));
  assert.ok(renderFixes({ ...r, findings: [] }, 'demo').includes('nothing to fix'));
});

test('a misspelt environment variable is reported, host-only and built-in names are not', () => {
  const dir = project({
    'package.json': pkg(['next']),
    '.env': 'STRIPE_SECRET_KEY=sk_value_that_must_not_appear\nDATABASE_URL=postgres://x\n',
    'lib/pay.ts': 'export const key = process.env.STRIPE_SECRET;\nexport const db = process.env.DATABASE_URL;\nexport const host = process.env.HOST_ONLY_TOKEN;\nexport const dev = process.env.NODE_ENV;\n',
  });
  const r = analyse(dir);
  const off = r.findings.filter((f) => f.rule === 'env-mismatch');
  assert.equal(off.length, 1);
  assert.ok(off[0].title.includes('STRIPE_SECRET') && off[0].title.includes('STRIPE_SECRET_KEY'));
  assert.ok(!JSON.stringify(r).includes('sk_value_that_must_not_appear'));
  const names = readEnv(scan(dir)).map((v) => v.name);
  assert.deepEqual(names, ['DATABASE_URL', 'HOST_ONLY_TOKEN', 'STRIPE_SECRET']);
});

test('the example environment file gets names only, and an existing file is topped up', () => {
  const dir = project({
    'package.json': pkg(['next']),
    '.env': 'OPENAI_API_KEY=secret_value_1\n',
    '.env.example': '# mine\nOPENAI_API_KEY=\n',
    'app/a.ts': 'const a = process.env.OPENAI_API_KEY;\nconst b = process.env.NEXT_PUBLIC_SITE_URL ?? "x";\nconst { RESEND_API_KEY } = process.env;\n',
  });
  assert.equal(analyse(dir).findings.filter((f) => f.rule === 'env-undocumented').length, 1);
  const target = join(dir, '.env.example');
  writeEnvExample(scan(dir), target);
  const text = readFileSync(target, 'utf8');
  assert.ok(text.startsWith('# mine\nOPENAI_API_KEY=\n'));
  assert.ok(text.includes('RESEND_API_KEY=\n') && text.includes('NEXT_PUBLIC_SITE_URL=\n'));
  assert.equal(text.match(/OPENAI_API_KEY=/g)!.length, 1);
  assert.ok(!text.includes('secret_value_1'));
  assert.equal(analyse(dir).findings.filter((f) => f.rule === 'env-undocumented').length, 0);
});
