import { DRAIN_RPS } from './exposure.js';
import { metricName, money, type Report } from './report.js';
import type { Finding, Severity } from './types.js';

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const count = (n: number) => n.toLocaleString('en-US');
const short = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n));
const sentence = (s: string) => { const t = s.trim(); return t ? t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : ''; };
const LEVEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const AREA: Record<string, string> = { bill: 'Cost', security: 'Security', data: 'Data', payments: 'Payments', upkeep: 'Upkeep' };
const USED_FOR: Record<string, string> = { hosting: 'Hosting', database: 'Database', auth: 'Sign-in', ai: 'AI models', email: 'Email', sms: 'Text messages', cache: 'Cache', payments: 'Payments', maps: 'Maps', search: 'Search', mobile: 'Mobile builds', other: 'Other' };
/** Fixed categorical order for cost shares; the sixth slot is the neutral "other". */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#b9bcc2'];
const ON_SERIES = ['#fff', '#fff', '#fff', '#0b0b0b', '#0b0b0b', '#0b0b0b'];
/** Status colours. Low is neutral on purpose: it is a note, not an alarm. */
const STATUS: Record<Severity, string> = { critical: '#dc3c3d', high: '#f18a59', medium: '#fbb315', low: '#b9bcc2' };

const CSS = `
@page { size: A4; margin: 15mm 15mm 17mm; @bottom-left { content: "Cost and risk review"; font: 9px 'Segoe UI', Arial, sans-serif; color: #666; } @bottom-right { content: counter(page) " / " counter(pages); font: 9px 'Segoe UI', Arial, sans-serif; color: #666; } }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #191919; font-size: 12.5px; line-height: 1.5; font-variant-numeric: tabular-nums; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@media screen { body { background: #e9eaec; } .sheet { width: 794px; margin: 28px auto; padding: 52px 56px 60px; background: #fff; box-shadow: 0 2px 18px rgba(0,0,0,.12); } }
h1 { font-size: 34px; line-height: 1.1; font-weight: 700; letter-spacing: -.6px; margin: 0; }
.top { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; padding-bottom: 16px; border-bottom: 2px solid #191919; }
.top .kind { font-size: 13px; color: #666; margin-bottom: 6px; }
.top .when { text-align: right; font-size: 11.5px; color: #666; line-height: 1.55; white-space: nowrap; }
.verdict { font-size: 19px; line-height: 1.35; font-weight: 600; letter-spacing: -.2px; margin: 20px 0 18px; max-width: 600px; }
.tiles { display: grid; gap: 10px; }
.tile { background: #f5f6f7; border-radius: 6px; padding: 12px 14px 13px; }
.tile .k { font-size: 11.5px; color: #666; }
.tile .v { font-size: 27px; font-weight: 700; letter-spacing: -.6px; line-height: 1.2; margin-top: 2px; }
.tile .s { font-size: 11px; color: #666; }
.tile.last { background: #191919; color: #fff; }
.tile.last .k, .tile.last .s { color: #c9cbcf; }
.duo { display: grid; grid-template-columns: 1.25fr 1fr; gap: 26px; margin-top: 22px; }
h3.cap { font-size: 12.5px; font-weight: 600; margin: 0 0 8px; }
.share { display: flex; gap: 2px; height: 30px; }
.share i { display: flex; align-items: center; justify-content: center; font-style: normal; font-size: 10.5px; font-weight: 600; min-width: 3px; overflow: hidden; white-space: nowrap; }
.share i:first-child { border-radius: 4px 0 0 4px; } .share i:last-child { border-radius: 0 4px 4px 0; } .share i:only-child { border-radius: 4px; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 8px; font-size: 11px; color: #444; }
.legend b { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }
.sev { display: grid; grid-template-columns: 62px 1fr 22px; gap: 5px 8px; align-items: center; font-size: 11.5px; }
.sev .bar { height: 12px; background: #f0f1f2; border-radius: 3px; overflow: hidden; }
.sev .bar i { display: block; height: 100%; border-radius: 3px; }
.sev .n { font-weight: 700; text-align: right; }
h2 { font-size: 19px; font-weight: 700; letter-spacing: -.3px; margin: 30px 0 4px; break-after: avoid; }
h2 + .lead { color: #666; margin: 0 0 12px; }
p { margin: 0 0 8px; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-size: 11px; font-weight: 600; color: #666; padding: 0 8px 6px 0; border-bottom: 1px solid #191919; }
td { padding: 7px 8px 7px 0; border-bottom: 1px solid #e7e7e7; vertical-align: top; }
th.r, td.r { text-align: right; padding-right: 0; padding-left: 8px; white-space: nowrap; }
tr { break-inside: avoid; }
tr.total td { font-weight: 700; border-bottom: 1px solid #191919; border-top: 1px solid #191919; }
tr.soft td { color: #666; font-size: 11.5px; }
td .mini { display: block; height: 4px; background: #257de0; border-radius: 2px; margin-top: 5px; }
.d { font-size: 11px; color: #555; line-height: 1.42; }
.note { font-size: 11px; color: #666; margin: 8px 0 0; }
.warn { background: #fff7e0; border-radius: 6px; padding: 9px 12px; font-size: 11.5px; margin-top: 16px; }
.chip { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 600; white-space: nowrap; }
.chip b { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
.f { border: 1px solid #e1e3e6; border-left-width: 5px; border-radius: 4px; padding: 11px 14px 12px; margin-top: 10px; break-inside: avoid; }
.f .fh { display: flex; gap: 14px; align-items: flex-start; justify-content: space-between; }
.f .meta { display: flex; gap: 10px; align-items: center; font-size: 11px; color: #666; margin-bottom: 3px; }
.f h4 { font-size: 14px; font-weight: 700; margin: 0; line-height: 1.3; }
.f .cost { text-align: right; flex: none; }
.f .cost b { display: block; font-size: 21px; letter-spacing: -.4px; line-height: 1.1; }
.f .cost span { font-size: 10.5px; color: #666; }
.f p { margin: 7px 0 0; }
.f .fix { background: #f5f6f7; border-radius: 4px; padding: 7px 10px; margin-top: 9px; }
.path { font: 11px Consolas, Menlo, 'Courier New', monospace; color: #333; word-break: break-all; }
.clean { background: #eef8f0; border-radius: 6px; padding: 10px 14px; }
ol.todo { list-style: none; padding: 0; margin: 0; counter-reset: n; }
ol.todo li { counter-increment: n; display: grid; grid-template-columns: 26px 1fr; gap: 10px; padding: 8px 0; border-bottom: 1px solid #e7e7e7; break-inside: avoid; }
ol.todo li::before { content: counter(n); width: 24px; height: 24px; border-radius: 50%; background: #191919; color: #fff; font-weight: 700; font-size: 11.5px; display: flex; align-items: center; justify-content: center; }
.kv td:first-child { width: 150px; font-weight: 600; }
svg text { font-family: 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif; }
`;

const chip = (s: Severity) => `<span class="chip"><b style="background:${STATUS[s]}"></b>${LEVEL[s]}</span>`;

function card(f: Finding, id: string): string {
  const where = [`${f.file}:${f.line}`, ...(f.routes ?? []).filter((x) => x !== f.file).slice(0, 5)];
  const more = (f.routes?.length ?? 0) > 6 ? ` and ${f.routes!.length - 6} more` : '';
  const drain = f.drainPerHourUsd && f.drainPerHourUsd >= 1 ? `<div class="cost"><b>${money(f.drainPerHourUsd)}</b><span>an hour, worst case</span></div>` : '';
  return `<div class="f" style="border-left-color:${STATUS[f.severity]}"><div class="fh"><div><div class="meta">${chip(f.severity)}<span>${id}</span><span>${AREA[f.area ?? 'bill']}</span></div><h4>${esc(f.title)}</h4></div>${drain}</div>
<p class="path">${where.map(esc).join('<br>')}${esc(more)}</p>
<p>${esc(f.detail)}</p>
${drain ? `<p class="d">Worst case assumes a single script calling it ${DRAIN_RPS} times a second.</p>` : ''}
${f.caveat ? `<p class="d">Note: ${esc(f.caveat)}</p>` : ''}
<p class="fix"><b>Fix.</b> ${esc(f.fix)}</p></div>`;
}

/** Log scale of active users with a marker where each free plan runs out. */
function runway(r: Report): string {
  const W = 682, L = 8, R = 8, axisY = 78;
  const lo = Math.min(r.scales[0], ...r.cliffs.map((c) => c.users)) * 0.8;
  const hi = Math.max(r.scales[r.scales.length - 1], ...r.cliffs.map((c) => c.users)) * 1.25;
  const x = (n: number) => L + ((Math.log10(n) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) * (W - L - R);
  const ticks = r.scales.map((n) => `<line x1="${x(n)}" x2="${x(n)}" y1="${axisY}" y2="${axisY + 5}" stroke="#c2c2c2"/><text x="${x(n)}" y="${axisY + 18}" font-size="10.5" fill="#666" text-anchor="middle">${count(n)}</text>`).join('');
  const rows = [14, 36, 58];
  const marks = r.cliffs.slice(0, 6).map((c, i) => {
    const cx = x(c.users), y = rows[i % rows.length];
    const anchor = cx > W * 0.72 ? 'end' : 'start';
    const tx = anchor === 'end' ? cx - 8 : cx + 8;
    return `<line x1="${cx}" x2="${cx}" y1="${y + 4}" y2="${axisY}" stroke="#191919" stroke-width="1"/><circle cx="${cx}" cy="${axisY}" r="5" fill="#191919" stroke="#fff" stroke-width="2"/><text x="${tx}" y="${y + 4}" font-size="11.5" fill="#191919" text-anchor="${anchor}"><tspan font-weight="700">${esc(c.name)}</tspan> ${count(c.users)} users, ${esc(metricName(c.metric))}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} 104" width="100%" role="img" aria-label="Active users at which each free plan runs out"><line x1="${L}" x2="${W - R}" y1="${axisY}" y2="${axisY}" stroke="#c2c2c2" stroke-width="2" stroke-linecap="round"/>${ticks}${marks}</svg>`;
}

export function renderHtml(r: Report, projectName: string, version: string): string {
  const typical = r.costs.typical;
  const sum = (row: { usd: number | null }[]) => row.reduce((s, c) => s + (c.usd ?? 0), 0);
  const totals = r.scales.map((_, k) => sum(typical[k]));
  const last = r.scales.length - 1;
  const bill = r.findings.filter((f) => !f.area || f.area === 'bill');
  const system = r.findings.filter((f) => f.area && f.area !== 'bill');
  const by = (lv: Severity) => r.findings.filter((f) => f.severity === lv).length;
  const priced = r.services.filter((s) => s.service?.plans || s.service?.models);
  const hasBill = priced.length > 0;
  const worst = bill.filter((f) => f.drainPerHourUsd).sort((a, b) => b.drainPerHourUsd! - a.drainPerHourUsd!)[0];
  const num = new Map<Finding, string>();
  bill.forEach((f, i) => num.set(f, `C${i + 1}`));
  system.forEach((f, i) => num.set(f, `S${i + 1}`));

  // The one-sentence verdict at the top.
  const serious = by('critical') + by('high');
  const costPart = hasBill ? `About ${money(totals[Math.min(1, last)])} a month at ${count(r.scales[Math.min(1, last)])} users and ${money(totals[last])} at ${count(r.scales[last])}.` : 'No paid services were recognised, so there is no bill to estimate.';
  const riskPart = !r.findings.length ? 'No issues found by these checks.'
    : serious ? `${serious} serious ${serious === 1 ? 'issue' : 'issues'} to fix before real users arrive.`
      : `${r.findings.length} ${r.findings.length === 1 ? 'issue' : 'issues'} to review, none serious.`;

  // Where the money goes at the largest size.
  const ranked = [...(typical[last] ?? [])].filter((c) => (c.usd ?? 0) > 0).sort((a, b) => b.usd! - a.usd!);
  const head = ranked.slice(0, 5);
  const rest = ranked.slice(5).reduce((s, c) => s + c.usd!, 0);
  const parts = [...head.map((c) => ({ name: c.name, usd: c.usd! })), ...(rest > 0 ? [{ name: 'Other', usd: rest }] : [])];
  const colourOf = (i: number, name: string) => (name === 'Other' ? 5 : i);
  const share = parts.length ? `<div class="share">${parts.map((p, i) => {
    const pct = (p.usd / totals[last]) * 100, k = colourOf(i, p.name);
    return `<i style="flex:${p.usd};background:${SERIES[k]};color:${ON_SERIES[k]}" title="${esc(p.name)}: ${money(p.usd)}">${pct >= 9 ? `${Math.round(pct)}%` : ''}</i>`;
  }).join('')}</div><div class="legend">${parts.map((p, i) => `<span><b style="background:${SERIES[colourOf(i, p.name)]}"></b>${esc(p.name)} ${money(p.usd)}</span>`).join('')}</div>` : '<p class="d">Nothing is billed at this size.</p>';

  const maxSev = Math.max(1, ...(['critical', 'high', 'medium', 'low'] as Severity[]).map(by));
  const sev = (['critical', 'high', 'medium', 'low'] as Severity[]).map((s) => `<span>${LEVEL[s]}</span><span class="bar"><i style="width:${(by(s) / maxSev) * 100}%;background:${STATUS[s]}"></i></span><span class="n">${by(s)}</span>`).join('');
  const topShare = (i: number) => (totals[last] > 0 && typical[last][i].usd ? (typical[last][i].usd! / totals[last]) * 100 : 0);
  const a = r.profile;
  const order = r.findings.slice(0, 8);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cost and risk review: ${esc(projectName)}</title><style>${CSS}</style></head><body><div class="sheet">

<div class="top">
  <div><div class="kind">Cost and risk review</div><h1>${esc(projectName)}</h1></div>
  <div class="when">${esc(r.generated)}<br>${count(r.filesRead)} files read<br>Prices as of ${esc(r.pricesChecked)}</div>
</div>

<p class="verdict">${costPart} ${riskPart}</p>

${hasBill ? `<div class="tiles" style="grid-template-columns:repeat(${r.scales.length},1fr)">
${r.scales.map((n, k) => `<div class="tile${k === last ? ' last' : ''}"><div class="k">${count(n)} users</div><div class="v">${money(totals[k])}</div><div class="s">a month, $${(totals[k] / n).toFixed(totals[k] / n < 1 ? 3 : 2)} per user</div></div>`).join('\n')}
</div>` : ''}

<div class="duo">
  <div><h3 class="cap">${hasBill ? `Where the money goes at ${count(r.scales[last])} users` : 'Bill'}</h3>${hasBill ? share : '<p class="d">No priced services found.</p>'}</div>
  <div><h3 class="cap">Issues found: ${r.findings.length}</h3><div class="sev">${sev}</div>${worst ? `<p class="note">Most expensive exposure: about <b>${money(worst.drainPerHourUsd!)}</b> an hour if abused.</p>` : ''}</div>
</div>

${r.cliffs.length ? `<h3 class="cap" style="margin-top:24px">When the free plans run out</h3>${runway(r)}` : ''}

${r.warnings.map((w) => `<div class="warn"><b>Not everything was read.</b> ${esc(w)}</div>`).join('')}

<h2>Summary</h2>
<p>${hasBill ? `The project uses ${r.services.length} paid ${r.services.length === 1 ? 'service' : 'services'}. Under typical use it costs about ${money(totals[0])} a month for ${count(r.scales[0])} active users and ${money(totals[last])} for ${count(r.scales[last])}.${ranked[0] ? ` At that size ${esc(ranked[0].name)} is the largest cost, at ${Math.round((ranked[0].usd! / totals[last]) * 100)}% of the bill.` : ''}` : 'No paid services were recognised in this project.'}${r.cliffs[0] ? ` The first free plan to run out is ${esc(r.cliffs[0].name)}, at about ${count(r.cliffs[0].users)} active users.` : ''}</p>
<p>${r.findings.length ? `The review found ${r.findings.length} ${r.findings.length === 1 ? 'issue' : 'issues'}: ${by('critical')} critical, ${by('high')} high, ${by('medium')} medium and ${by('low')} low.${serious ? ' The critical and high items should be fixed before the system takes real users or real money.' : ''}` : 'The checks found no issues. They are pattern checks on the code, so this is not proof that the system is safe.'}</p>

<h2>Services the system pays for</h2>
${r.services.length ? `<table><tr><th>Service</th><th>Used for</th><th>How it was identified</th></tr>
${r.services.map((s) => `<tr><td><b>${esc(s.service?.name ?? s.detected.id)}</b></td><td>${esc(USED_FOR[s.service?.category ?? ''] ?? '')}</td><td class="d">${s.detected.assumed ? 'Assumed: ' : ''}${esc(s.detected.evidence[0])}</td></tr>`).join('\n')}</table>` : '<p>None recognised.</p>'}

${hasBill ? `<h2>Estimated monthly bill</h2>
<p class="lead">Typical use, US dollars, by number of monthly active users. Each service is priced on the cheapest published plan that covers the usage.</p>
<table><tr><th>Service</th>${r.scales.map((n) => `<th class="r">${count(n)}</th>`).join('')}</tr>
${typical[0].map((svc, i) => `<tr><td>${esc(svc.name)}${topShare(i) >= 1 ? `<span class="mini" style="width:${Math.max(2, topShare(i))}%"></span>` : ''}</td>${r.scales.map((_, k) => `<td class="r">${money(typical[k][i].usd)}</td>`).join('')}</tr>`).join('\n')}
<tr class="total"><td>Total a month</td>${totals.map((t) => `<td class="r">${money(t)}</td>`).join('')}</tr>
<tr class="soft"><td>Light to heavy use</td>${r.scales.map((_, k) => `<td class="r">${money(sum(r.costs.light[k]))} to ${money(sum(r.costs.heavy[k]))}</td>`).join('')}</tr></table>
<p class="note">The blue bar under each service is its share of the bill at ${count(r.scales[last])} users.</p>
<table style="margin-top:16px"><tr><th style="width:18%">Service</th><th style="width:22%">Plan at ${short(r.scales[last])} users</th><th style="width:18%">Main cost</th><th>Remarks</th></tr>
${typical[last].map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.plan ?? 'n/a')}</td><td>${c.top ? esc(sentence(metricName(c.top)).slice(0, -1)) : ''}</td><td class="d">${esc([c.note, r.services.find((s) => (s.service?.name ?? '') === c.name)?.service?.notes].filter((x): x is string => !!x).map(sentence).join(' '))}</td></tr>`).join('\n')}</table>` : ''}

<h2>Who can run up the bill</h2>
${bill.length ? `<p class="lead">Places where a paid service can be triggered by someone who should not be able to, or with no limit.</p>${bill.map((f) => card(f, num.get(f)!)).join('\n')}` : '<p class="clean">No exposure was found by these checks.</p>'}

<h2>Other issues in the system</h2>
${system.length ? `<p class="lead">Problems that are common in applications built quickly with AI coding tools.</p>${system.map((f) => card(f, num.get(f)!)).join('\n')}` : '<p class="clean">None found by these checks.</p>'}

${order.length ? `<h2>What to fix first</h2>
<ol class="todo">${order.map((f) => `<li><div>${chip(f.severity)} <span class="d">${num.get(f)}</span><br><b>${esc(f.title)}.</b> ${esc(f.fix)}</div></li>`).join('\n')}</ol>
${r.findings.length > order.length ? `<p class="note">The remaining ${r.findings.length - order.length} items follow in the order listed above.</p>` : ''}` : ''}

<h2>Method, assumptions and limits</h2>
<table class="kv">
<tr><td>What was read</td><td>${count(r.filesRead)} source and configuration files (JavaScript, TypeScript, SQL). Environment files were read for variable names only; no secret value is stored or shown here.</td></tr>
<tr><td>Typical user</td><td>${a.sessions} visits a month; ${a.pageViews} page views and ${a.apiCalls} backend calls per visit; ${a.aiCalls} AI requests per visit of ${count(a.tokensIn)} tokens in and ${count(a.tokensOut)} out; ${a.emails} emails and ${a.fileMbPerUser} MB of stored files a month.</td></tr>
<tr><td>The bill</td><td>An order of magnitude, not a quote. It depends on how users behave; replace the typical-user figures with measured ones when you have them.</td></tr>
<tr><td>The issues</td><td>Found by matching patterns in the code without running it. A listed issue may be protected in a way the checks do not recognise, and a real problem may be missed. This does not replace a security audit.</td></tr>
</table>
${priced.length ? `<table style="margin-top:14px"><tr><th>Price source</th><th>Page</th><th class="r">Read on</th></tr>
${priced.map((s) => `<tr><td>${esc(s.service!.name)}</td><td class="path">${esc(s.service!.pricingUrl)}</td><td class="r">${esc(s.service!.checked)}</td></tr>`).join('\n')}</table>` : ''}
<p class="note">Produced by vaglio ${esc(version)}.</p>

</div></body></html>
`;
}
