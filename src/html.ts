import { DRAIN_RPS } from './exposure.js';
import { metricName, money, type Report } from './report.js';
import type { Finding, Severity } from './types.js';

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const count = (n: number) => n.toLocaleString('en-US');
const LEVEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const USED_FOR: Record<string, string> = { hosting: 'Hosting', database: 'Database', auth: 'Sign-in', ai: 'AI models', email: 'Email', sms: 'Text messages', cache: 'Cache', payments: 'Payments', maps: 'Maps', search: 'Search', mobile: 'Mobile builds', other: 'Other' };
const sentence = (s: string) => { const t = s.trim(); return t ? t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : ''; };
const AREA: Record<string, string> = { bill: 'Cost', security: 'Security', data: 'Data', payments: 'Payments', upkeep: 'Upkeep' };

const CSS = `
@page { size: A4; margin: 16mm 17mm 18mm; @bottom-left { content: "Cost and risk review"; font: 9.5px 'Times New Roman', serif; color: #555; } @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 9.5px 'Times New Roman', serif; color: #555; } }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Times New Roman', Times, serif; color: #111; font-size: 13.5px; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@media screen { body { background: #6b7280; } .sheet { width: 794px; margin: 24px auto; padding: 48px 64px 56px; background: #fff; box-shadow: 0 6px 30px rgba(0,0,0,.3); } }
.masthead { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 10px; border-bottom: 3px solid #111; }
.brand .name { font: 700 22px 'Times New Roman', serif; letter-spacing: 1.5px; }
.brand .sub { font-size: 12px; color: #444; margin-top: 2px; }
.doc { text-align: right; }
.doc .t { font: 700 24px Arial, sans-serif; letter-spacing: 7px; margin-right: -7px; }
.doc .s { font-size: 12px; color: #444; margin-top: 4px; }
.meta { display: grid; grid-template-columns: 1.15fr 1fr; gap: 0 28px; margin: 14px 0; font-size: 13px; }
.meta table { width: 100%; border-collapse: collapse; }
.meta td { padding: 2px 0; vertical-align: top; }
.meta td:first-child { color: #444; width: 112px; }
.boxes { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #333; margin-bottom: 18px; }
.boxes > div { text-align: center; padding: 8px 6px 7px; border-right: 1px solid #333; }
.boxes > div:last-child { border-right: 0; }
.boxes .l { font: 400 10.5px Arial, sans-serif; letter-spacing: 2px; color: #333; }
.boxes .v { font: 700 21px 'Times New Roman', serif; margin: 3px 0 1px; }
.boxes .d { font-size: 11.5px; color: #444; }
h2 { font: 700 18px 'Times New Roman', serif; margin: 22px 0 8px; padding-bottom: 5px; border-bottom: 1.5px solid #111; break-after: avoid; }
p { margin: 0 0 8px; }
table.grid { width: 100%; border-collapse: collapse; }
.grid td, .grid th { border: 1px solid #333; padding: 5px 8px; vertical-align: top; }
.grid th { background: #E7E7E7; text-align: left; font-weight: 700; }
.grid .r { text-align: right; white-space: nowrap; }
.grid .c { text-align: center; white-space: nowrap; }
.grid .d { font-size: 11.5px; color: #333; line-height: 1.38; }
.grid tr.total td { font-weight: 700; border-top: 2px solid #111; }
.grid tr { break-inside: avoid; }
table.keep { break-inside: avoid; }
.kv td:first-child { background: #E7E7E7; font-weight: 700; width: 190px; }
.note { font-size: 11.5px; color: #444; margin: 5px 0 0; }
.lvl { font: 700 9.5px Arial, sans-serif; letter-spacing: 1px; text-transform: uppercase; white-space: nowrap; }
.lvl.critical, .lvl.high { color: #9B1C1C; }
.lvl.medium { color: #8A5A00; }
.lvl.low { color: #555; }
.item { border: 1px solid #333; margin-top: 10px; break-inside: avoid; }
.item .h { display: flex; gap: 10px; align-items: baseline; padding: 6px 10px; background: #E7E7E7; border-bottom: 1px solid #333; }
.item .h .n { font-weight: 700; width: 30px; flex: none; }
.item .h .t { font-weight: 700; flex: 1; }
.item .b { padding: 7px 10px 8px; }
.item .b p { margin: 0 0 5px; }
.item .b p:last-child { margin: 0; }
.path { font: 11.5px Consolas, 'Courier New', monospace; word-break: break-all; }
ol, ul { margin: 4px 0 0; padding-left: 20px; }
li { margin-bottom: 4px; }
a { color: inherit; }
`;

function findingBlock(f: Finding, n: string): string {
  const where = [`${f.file}:${f.line}`, ...(f.routes ?? []).filter((x) => x !== f.file).slice(0, 6)];
  const more = (f.routes?.length ?? 0) > 7 ? ` and ${f.routes!.length - 7} more` : '';
  return `<div class="item"><div class="h"><span class="n">${n}</span><span class="t">${esc(f.title)}</span><span class="lvl ${f.severity}">${LEVEL[f.severity]}</span></div><div class="b">
<p class="path">${where.map(esc).join('<br>')}${esc(more)}</p>
<p>${esc(f.detail)}</p>
${f.drainPerHourUsd && f.drainPerHourUsd >= 1 ? `<p><b>Worst case:</b> about ${money(f.drainPerHourUsd)} an hour if a single script calls it ${DRAIN_RPS} times a second.</p>` : ''}
${f.caveat ? `<p class="note">Note: ${esc(f.caveat)}</p>` : ''}
<p><b>What to do:</b> ${esc(f.fix)}</p></div></div>`;
}

export function renderHtml(r: Report, projectName: string, version: string): string {
  const typical = r.costs.typical;
  const sum = (row: { usd: number | null }[]) => row.reduce((s, c) => s + (c.usd ?? 0), 0);
  const totals = r.scales.map((_, k) => sum(typical[k]));
  const bill = r.findings.filter((f) => !f.area || f.area === 'bill');
  const system = r.findings.filter((f) => f.area && f.area !== 'bill');
  const by = (lv: Severity) => r.findings.filter((f) => f.severity === lv).length;
  const serious = by('critical') + by('high');
  const firstCliff = r.cliffs[0];
  const last = r.scales.length - 1;
  const mid = Math.min(1, last);
  const priced = r.services.filter((s) => s.service?.plans || s.service?.models);
  const worst = bill.filter((f) => f.drainPerHourUsd).sort((a, b) => b.drainPerHourUsd! - a.drainPerHourUsd!)[0];

  const summary: string[] = [];
  if (!r.services.length) summary.push('No paid services were recognised in this project, so no bill could be estimated.');
  else {
    summary.push(`The project uses ${r.services.length} paid ${r.services.length === 1 ? 'service' : 'services'}. Under typical use the running cost is estimated at ${money(totals[0])} a month for ${count(r.scales[0])} active users, rising to ${money(totals[last])} a month at ${count(r.scales[last])}.`);
    const top = [...typical[last]].filter((c) => c.usd).sort((a, b) => b.usd! - a.usd!)[0];
    if (top && totals[last] > 0) summary.push(`At that size the largest cost is ${esc(top.name)}, at ${Math.round((top.usd! / totals[last]) * 100)}% of the bill.`);
    if (firstCliff) summary.push(`The first free plan to run out is ${esc(firstCliff.name)}, at about ${count(firstCliff.users)} active users.`);
  }
  if (!r.findings.length) summary.push('The checks in this review found no issues. That is the result of pattern checks on the code and is not proof that the system is safe.');
  else {
    summary.push(`The review found ${r.findings.length} ${r.findings.length === 1 ? 'issue' : 'issues'}: ${by('critical')} critical, ${by('high')} high, ${by('medium')} medium and ${by('low')} low.${serious ? ' The critical and high items should be fixed before the system takes real users or real money.' : ''}`);
    if (worst) summary.push(`The most expensive exposure could cost about ${money(worst.drainPerHourUsd!)} an hour if abused.`);
  }

  const order = [...r.findings].slice(0, 8);
  const num = new Map<Finding, string>();
  bill.forEach((f, i) => num.set(f, `C${i + 1}`));
  system.forEach((f, i) => num.set(f, `S${i + 1}`));
  let sec = 0;
  const h2 = (t: string) => `<h2>${++sec}. ${t}</h2>`;
  const a = r.profile;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cost and risk review: ${esc(projectName)}</title><style>${CSS}</style></head><body><div class="sheet">

<div class="masthead">
  <div class="brand"><div class="name">${esc(projectName)}</div><div class="sub">Running cost and system risk</div></div>
  <div class="doc"><div class="t">REVIEW</div><div class="s">${esc(r.generated)}</div></div>
</div>

<div class="meta">
  <table><tr><td>Project</td><td>${esc(projectName)}</td></tr><tr><td>Files read</td><td>${count(r.filesRead)}</td></tr><tr><td>Languages</td><td>JavaScript and TypeScript</td></tr></table>
  <table><tr><td>Date</td><td>${esc(r.generated)}</td></tr><tr><td>Prices as of</td><td>${esc(r.pricesChecked)}</td></tr><tr><td>Produced by</td><td>billshock ${esc(version)}</td></tr></table>
</div>

<div class="boxes">
  <div><div class="l">AT ${count(r.scales[mid])} USERS</div><div class="v">${r.services.length ? money(totals[mid]) : 'n/a'}</div><div class="d">per month</div></div>
  <div><div class="l">AT ${count(r.scales[last])} USERS</div><div class="v">${r.services.length ? money(totals[last]) : 'n/a'}</div><div class="d">per month</div></div>
  <div><div class="l">FREE PLANS END</div><div class="v">${firstCliff ? count(firstCliff.users) : 'n/a'}</div><div class="d">${firstCliff ? 'active users' : 'no limit found'}</div></div>
  <div><div class="l">ISSUES FOUND</div><div class="v">${r.findings.length}</div><div class="d">${by('critical')} critical, ${by('high')} high</div></div>
</div>

${r.warnings.map((w) => `<p class="note"><b>Coverage:</b> ${esc(w)}</p>`).join('')}

${h2('Summary')}
${summary.map((s) => `<p>${s}</p>`).join('\n')}

${h2('Services the system pays for')}
${r.services.length ? `<table class="grid"><tr><th>Service</th><th>Used for</th><th>How it was identified</th></tr>
${r.services.map((s) => `<tr><td><b>${esc(s.service?.name ?? s.detected.id)}</b></td><td>${esc(USED_FOR[s.service?.category ?? ''] ?? '')}</td><td class="d">${s.detected.assumed ? 'Assumed: ' : ''}${esc(s.detected.evidence[0])}</td></tr>`).join('\n')}
</table>` : '<p>None recognised.</p>'}

${priced.length ? `${h2('Estimated monthly bill')}
<p>Typical use, in US dollars, at each number of monthly active users. Each service is priced on the cheapest published plan that covers the usage.</p>
<table class="grid${typical[0].length <= 14 ? ' keep' : ''}"><tr><th>Service</th>${r.scales.map((n) => `<th class="r">${count(n)}</th>`).join('')}</tr>
${typical[0].map((svc, i) => `<tr><td>${esc(svc.name)}</td>${r.scales.map((_, k) => `<td class="r">${money(typical[k][i].usd)}</td>`).join('')}</tr>`).join('\n')}
<tr class="total"><td>Total per month</td>${totals.map((t) => `<td class="r">${money(t)}</td>`).join('')}</tr>
<tr><td>Light to heavy use</td>${r.scales.map((_, k) => `<td class="r">${money(sum(r.costs.light[k]))} to ${money(sum(r.costs.heavy[k]))}</td>`).join('')}</tr>
<tr><td>Per user</td>${totals.map((t, k) => `<td class="r">$${(t / r.scales[k]).toFixed(t / r.scales[k] < 1 ? 3 : 2)}</td>`).join('')}</tr></table>
<table class="grid" style="margin-top:10px"><tr><th style="width:17%">Service</th><th style="width:21%">Plan at ${count(r.scales[last])} users</th><th style="width:17%">Main cost</th><th>Remarks</th></tr>
${typical[last].map((c, i) => `<tr><td>${esc(c.name)}</td><td>${esc(c.plan ?? 'n/a')}</td><td>${c.top ? esc(sentence(metricName(c.top)).slice(0, -1)) : ''}</td><td class="d">${esc([c.note, r.services.find((s) => (s.service?.name ?? '') === c.name)?.service?.notes].filter((x): x is string => !!x).map(sentence).join(' '))}</td></tr>`).join('\n')}
</table>` : ''}

${r.cliffs.length ? `${h2('Where the free plans run out')}
<table class="grid"><tr><th>Service</th><th class="r">Active users</th><th>Limit reached first</th></tr>
${r.cliffs.map((c) => `<tr><td>${esc(c.name)}</td><td class="r">about ${count(c.users)}</td><td>${esc(metricName(c.metric))}</td></tr>`).join('\n')}</table>
<p class="note">On most free plans the service stops or is paused at the limit; it does not start billing by itself.</p>` : ''}

${h2('Who can run up the bill')}
${bill.length ? `<p>Places where a paid service can be triggered by someone who should not be able to, or without any limit.</p>${bill.map((f) => findingBlock(f, num.get(f)!)).join('\n')}` : '<p>No exposure was found by the checks in this review.</p>'}

${h2('Other issues in the system')}
${system.length ? `<p>Problems that are common in applications built quickly with AI coding tools.</p>
<table class="grid"><tr><th class="c">No.</th><th>Issue</th><th>Area</th><th>Level</th></tr>
${system.map((f) => `<tr><td class="c">${num.get(f)}</td><td>${esc(f.title)}</td><td>${AREA[f.area!] ?? ''}</td><td><span class="lvl ${f.severity}">${LEVEL[f.severity]}</span></td></tr>`).join('\n')}</table>
${system.map((f) => findingBlock(f, num.get(f)!)).join('\n')}` : '<p>None found by the checks in this review.</p>'}

${order.length ? `${h2('Recommended order of work')}
<ol>${order.map((f) => `<li><b>${num.get(f)}</b> (${LEVEL[f.severity].toLowerCase()}): ${esc(f.fix)}</li>`).join('\n')}</ol>
${r.findings.length > order.length ? `<p class="note">The remaining ${r.findings.length - order.length} items follow in the order listed above.</p>` : ''}` : ''}

${h2('Method, assumptions and limits')}
<table class="grid kv">
<tr><td>What was read</td><td>${count(r.filesRead)} source and configuration files. Environment files were read for variable names only; no secret value is stored or shown in this document.</td></tr>
<tr><td>Typical user</td><td>${a.sessions} visits a month; ${a.pageViews} page views and ${a.apiCalls} backend calls per visit; ${a.aiCalls} AI requests per visit of ${count(a.tokensIn)} tokens in and ${count(a.tokensOut)} out; ${a.emails} emails and ${a.fileMbPerUser} MB of stored files per month.</td></tr>
<tr><td>Prices</td><td>Read from each provider's public pricing page on ${esc(r.pricesChecked)}. Prices change; check the source before relying on a figure.</td></tr>
<tr><td>Accuracy of the bill</td><td>An order of magnitude, not a quote. It depends on how users behave, and the typical-user figures above are defaults that should be replaced with measured ones.</td></tr>
<tr><td>Accuracy of the issues</td><td>Found by matching patterns in the code without running it. A listed issue may be protected in a way the checks do not recognise, and a real problem may be missed. This review does not replace a security audit.</td></tr>
</table>
${priced.length ? `<table class="grid" style="margin-top:10px"><tr><th>Price source</th><th>Page</th><th>Read on</th></tr>
${priced.map((s) => `<tr><td>${esc(s.service!.name)}</td><td class="d path">${esc(s.service!.pricingUrl)}</td><td class="c">${esc(s.service!.checked)}</td></tr>`).join('\n')}</table>` : ''}

</div></body></html>
`;
}
