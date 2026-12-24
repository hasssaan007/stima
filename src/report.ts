import type { ServiceCost } from './cost.js';
import type { Profile } from './cost.js';
import { DRAIN_RPS } from './exposure.js';
import type { Detected, Finding, Service, Severity } from './types.js';

export interface Report {
  dir: string;
  pricesChecked: string;
  services: { detected: Detected; service?: Service }[];
  scales: number[];
  /** costs[intensity][scaleIndex] */
  costs: Record<'light' | 'typical' | 'heavy', ServiceCost[][]>;
  cliffs: { name: string; users: number; metric: string }[];
  findings: Finding[];
  filesRead: number;
  /** Date the report was produced, YYYY-MM-DD. */
  generated: string;
  profile: Profile;
  warnings: string[];
}

const METRIC: Record<string, string> = {
  mau: 'active users', edge_requests: 'requests', fn_invocations: 'function calls', bandwidth_gb: 'data transfer',
  cpu_hours: 'function CPU time', cpu_ms: 'function CPU time', db_gb: 'database size', db_egress_gb: 'database data transfer',
  storage_gb: 'file storage', storage_egress_gb: 'file downloads', reads: 'database reads', writes: 'database writes',
  realtime_messages: 'realtime messages', redis_commands: 'Redis commands', emails: 'emails', sms: 'text messages',
  map_loads: 'map loads', searches: 'searches', credits: 'usage credits', cu_hours: 'database compute time', update_mau: 'app update users',
};
export const metricName = (m: string) => METRIC[m] ?? m.replace(/_/g, ' ');

export function money(n: number | null): string {
  if (n === null) return 'n/a';
  if (n < 0.5) return '$0';
  if (n < 100) return '$' + Math.round(n);
  return '$' + Math.round(n).toLocaleString('en-US');
}
const count = (n: number) => n.toLocaleString('en-US');
const total = (row: ServiceCost[]) => row.reduce((s, c) => s + (c.usd ?? 0), 0);

function paint(on: boolean) {
  const c = (code: string) => (s: string) => (on ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { bold: c('1'), dim: c('2'), red: c('31'), yellow: c('33'), green: c('32'), cyan: c('36') };
}

export function renderTerminal(r: Report, color: boolean): string {
  const p = paint(color);
  const out: string[] = [];
  const head = (s: string) => { out.push('', p.bold(s)); };
  out.push(p.bold('stima') + p.dim(`  ${r.dir}`));
  for (const w of r.warnings) out.push(p.yellow(`! ${w}`));

  head('WHAT YOUR APP PAYS FOR');
  if (!r.services.length) out.push('  No paid services recognised.');
  const w0 = Math.max(12, ...r.services.map((s) => (s.service?.name ?? s.detected.id).length)) + 2;
  for (const s of r.services) {
    const name = (s.service?.name ?? s.detected.id).padEnd(w0);
    out.push(`  ${name}${p.dim((s.detected.assumed ? 'assumed: ' : '') + s.detected.evidence[0])}`);
  }

  const typical = r.costs.typical;
  if (typical[0]?.length) {
    head('MONTHLY BILL  (typical use, US dollars)');
    const col = 16;
    const cell = (s: string) => s.padStart(col);
    out.push(p.dim('  ' + 'active users'.padEnd(w0) + r.scales.map((n) => cell(count(n))).join('')));
    typical[0].forEach((svc, i) => {
      out.push('  ' + svc.name.padEnd(w0) + r.scales.map((_, k) => cell(money(typical[k][i].usd))).join(''));
    });
    out.push('  ' + p.bold('TOTAL'.padEnd(w0) + r.scales.map((_, k) => cell(money(total(typical[k])))).join('')));
    out.push(p.dim('  ' + 'light to heavy'.padEnd(w0) + r.scales.map((_, k) => cell(`${money(total(r.costs.light[k]))}-${money(total(r.costs.heavy[k]))}`)).join('')));
    const last = r.scales.length - 1;
    const notes = new Set<string>();
    typical[last].forEach((c) => {
      if (c.usd === null) notes.add(`${c.name}: ${c.note}`);
      else if (c.note) notes.add(`${c.name}: ${c.note}`);
      else if (c.plan && c.usd > 0) notes.add(`${c.name}: ${c.plan} at ${count(r.scales[last])} users` + (c.top ? `, mostly ${metricName(c.top)}` : ''));
    });
    for (const n of notes) out.push(p.dim(`  - ${n}`));

  }

  if (r.cliffs.length) {
    head('WHERE THE FREE PLANS RUN OUT');
    for (const c of r.cliffs) out.push(`  ${c.name.padEnd(w0)}at about ${p.bold(count(c.users))} active users (${metricName(c.metric)})`);
  }

  const tone: Record<Severity, (s: string) => string> = { critical: p.red, high: p.red, medium: p.yellow, low: p.dim };
  const groups: [string, Finding[]][] = [
    ['WHO CAN RUN UP YOUR BILL', r.findings.filter((f) => !f.area || f.area === 'bill')],
    ['OTHER ISSUES IN THE APP', r.findings.filter((f) => f.area && f.area !== 'bill')],
  ];
  for (const [title, list] of groups) {
  head(title);
  if (!list.length) out.push(p.green('  Nothing found.') + p.dim(' This is a pattern check, not proof that the app is safe.'));
  for (const f of list) {
    out.push(`  ${tone[f.severity](f.severity.toUpperCase().padEnd(9))}${p.bold(f.title)}`);
    out.push(`           ${p.cyan(`${f.file}:${f.line}`)}`);
    if (f.routes && f.routes.length > 1) {
      for (const x of f.routes.slice(1, 5)) out.push(`           ${p.cyan(x)}`);
      if (f.routes.length > 5) out.push(p.dim(`           and ${f.routes.length - 5} more`));
    }
    out.push(`           ${f.detail}`);
    if (f.drainPerHourUsd && f.drainPerHourUsd >= 1) out.push(`           Worst case about ${p.bold(money(f.drainPerHourUsd))} an hour if one script calls it ${DRAIN_RPS} times a second.`);
    if (f.caveat) out.push(p.dim(`           Note: ${f.caveat}`));
    out.push(`           Fix: ${f.fix}`, '');
  }
  }

  const left = r.services.filter((s) => s.service?.notes && (s.service.plans || s.service.models));
  if (left.length) {
    head('WHAT THE NUMBERS LEAVE OUT');
    for (const s of left) out.push(p.dim(`  ${s.service!.name}: ${s.service!.notes}`));
  }

  head('ASSUMPTIONS');
  const a = r.profile;
  out.push(p.dim(`  A typical user visits ${a.sessions} times a month, views ${a.pageViews} pages and makes ${a.apiCalls} backend calls per visit,`));
  const hasAi = r.services.some((s) => s.service?.models);
  out.push(p.dim(`  ${hasAi ? `makes ${a.aiCalls} AI requests per visit (${count(a.tokensIn)} tokens in, ${count(a.tokensOut)} out), ` : ''}stores ${a.fileMbPerUser} MB of files and gets ${a.emails} emails a month.`));
  out.push(p.dim(`  Change any of these in stima.config.json. Prices were read from each provider's page on ${r.pricesChecked}.`));
  out.push(p.dim('  Estimates are rough by nature: read them as an order of magnitude, not a quote.'));
  out.push('', p.dim('  Next:  --report review.pdf  for a document to share,  --fix stima-fixes.md  for a task list to paste into your AI assistant.'));
  return out.join('\n') + '\n';
}

export function renderMarkdown(r: Report): string {
  const o: string[] = ['# Stima report', '', `Prices checked ${r.pricesChecked}. Estimates are an order of magnitude, not a quote.`, ''];
  o.push('## Monthly bill (typical use, USD)', '', `| Service | ${r.scales.map(count).join(' | ')} |`, `|---|${r.scales.map(() => '--:').join('|')}|`);
  const t = r.costs.typical;
  (t[0] ?? []).forEach((svc, i) => o.push(`| ${svc.name} | ${r.scales.map((_, k) => money(t[k][i].usd)).join(' | ')} |`));
  o.push(`| **Total** | ${r.scales.map((_, k) => `**${money(total(t[k]))}**`).join(' | ')} |`);
  o.push(`| Light to heavy | ${r.scales.map((_, k) => `${money(total(r.costs.light[k]))}-${money(total(r.costs.heavy[k]))}`).join(' | ')} |`, '');
  if (r.cliffs.length) {
    o.push('## Where the free plans run out', '');
    for (const c of r.cliffs) o.push(`- **${c.name}**: about ${count(c.users)} active users (${metricName(c.metric)})`);
    o.push('');
  }
  o.push('## Issues found', '');
  if (!r.findings.length) o.push('Nothing found. This is a pattern check, not proof that the app is safe.');
  for (const f of r.findings) {
    o.push(`### ${f.severity.toUpperCase()}: ${f.title}`, '', `\`${f.file}:${f.line}\``, '');
    if (f.routes && f.routes.length > 1) o.push(`Also reached from: ${f.routes.slice(1).map((x) => `\`${x}\``).join(', ')}`, '');
    o.push(f.detail);
    if (f.drainPerHourUsd && f.drainPerHourUsd >= 1) o.push('', `Worst case about ${money(f.drainPerHourUsd)} an hour at ${DRAIN_RPS} requests a second.`);
    if (f.caveat) o.push('', `Note: ${f.caveat}`);
    o.push('', `**Fix:** ${f.fix}`, '');
  }
  return o.join('\n') + '\n';
}

/** A task list a developer can paste into an AI coding assistant, or work through by hand. */
export function renderFixes(r: Report, projectName: string): string {
  if (!r.findings.length) return `# Fixes for ${projectName}\n\nStima found nothing to fix on ${r.generated}.\n`;
  const items = r.findings.map((f, i) => {
    const where = [`${f.file}:${f.line}`, ...(f.routes ?? []).filter((x) => x !== f.file)];
    return `## ${i + 1}. ${f.title} (${f.severity})

Where:
${where.map((w) => `- ${w}`).join('\n')}

Problem: ${f.detail}${f.caveat ? `\n\nNote: ${f.caveat}` : ''}

Do: ${f.fix}
`;
  }).join('\n');
  return `# Fixes for ${projectName}

Paste this file into your AI coding assistant, or work through it yourself. It was written by Stima on ${r.generated}.

Fix the ${r.findings.length} ${r.findings.length === 1 ? 'issue' : 'issues'} below in this project, most serious first. Follow these rules:

- Read each file named before you change it. If the code is already protected in a way the note missed, say so and leave it alone.
- Change only what the item needs. Do not restructure other code.
- Use the login, rate-limit and validation tools the project already has before adding a new package.
- Never print, log or move the value of a secret. If a key is written in source, move it to an environment variable and tell me to rotate it.
- After each item, tell me what you changed and how I can check it.

${items}`;
}
