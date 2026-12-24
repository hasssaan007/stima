import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRAIN_RPS } from './exposure.js';
import { metricName, money, type Report } from './report.js';
import type { Finding, Severity } from './types.js';

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const count = (n: number) => n.toLocaleString('en-US');
const sentence = (s: string) => { const t = s.trim(); return t ? t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : ''; };
const LEVELS: Severity[] = ['critical', 'high', 'medium', 'low'];
const LEVEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const USED_FOR: Record<string, string> = { hosting: 'Hosting', database: 'Database', auth: 'Sign-in', ai: 'AI models', email: 'Email', sms: 'Text messages', cache: 'Cache', payments: 'Payments', maps: 'Maps', search: 'Search', mobile: 'Mobile builds', other: 'Other' };
const BLUE = '#1E36C4';
/** Status colours, always shown with the level written next to them. Low is neutral: a note, not an alarm. */
const STATUS: Record<Severity, string> = { critical: '#D7261E', high: '#F0701A', medium: '#EDAA00', low: '#9AA0A8' };

/** Embeds the two open-licence typefaces so the document looks the same on every machine. */
function fontFaces(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const face = (file: string, family: string, weight: string) => {
    for (const dir of [join(here, '../../assets'), join(here, '../assets')]) {
      const p = join(dir, file);
      if (existsSync(p)) return `@font-face{font-family:'${family}';font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${readFileSync(p).toString('base64')}) format('woff2');}`;
    }
    return '';
  };
  return face('BricolageGrotesque.woff2', 'Bricolage Grotesque', '400 800') + face('InstrumentSans.woff2', 'Instrument Sans', '400 700');
}

const CSS = `
@page { size: A4; margin: 17mm 16mm 18mm; @bottom-left { content: "Cost and risk review"; font: 9px 'Instrument Sans', Arial, sans-serif; color: #555; } @bottom-right { content: counter(page); font: 600 9px 'Instrument Sans', Arial, sans-serif; color: #000; } }
@page :first { margin: 0; @bottom-left { content: none; } @bottom-right { content: none; } }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Instrument Sans', 'Segoe UI', Helvetica, Arial, sans-serif; color: #000; font-size: 12.5px; line-height: 1.5; font-variant-numeric: tabular-nums; -webkit-print-color-adjust: exact; print-color-adjust: exact; }

.cover { width: 210mm; height: 297mm; background: ${BLUE}; color: #fff; padding: 17mm 16mm 15mm; display: flex; flex-direction: column; break-after: page; overflow: hidden; }
.cover .row { display: flex; justify-content: space-between; font-size: 13px; color: #CBD3FF; }
.cover h1 { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-weight: 700; font-size: 58px; line-height: 1; letter-spacing: -1.6px; margin: 30px 0 0; overflow-wrap: anywhere; }
.ladder { margin-top: auto; }
.ladder div { border-top: 1px solid rgba(255,255,255,.28); padding: 9px 0 12px; }
.ladder b { display: block; line-height: .92; white-space: nowrap; }
.ladder span { display: block; margin-bottom: 6px; }
.cover .row b { color: #fff; font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 17px; font-weight: 700; letter-spacing: -.3px; margin-right: 12px; }
.grp { margin: 10px 0 10px; }
.grp td { padding: 7px 10px 7px 0; }
.grp td.id { width: 30px; color: #555; }
.grp td.c { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-weight: 700; font-size: 15px; }
.ladder b { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-weight: 700; letter-spacing: -.035em; }
.ladder span { font-size: 13px; color: #CBD3FF; }
.cover .foot { margin-top: 22px; padding-top: 16px; border-top: 3px solid #fff; display: grid; grid-template-columns: 1fr 1fr; gap: 30px; font-size: 14px; line-height: 1.45; }
.cover .foot .q { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 21px; font-weight: 600; line-height: 1.25; letter-spacing: -.3px; }
.cover .foot .s { color: #CBD3FF; font-size: 12px; }

@media screen { body { background: #d9dbe0; } .cover, .body { margin: 24px auto; box-shadow: 0 2px 18px rgba(0,0,0,.16); } .body { width: 210mm; background: #fff; padding: 17mm 16mm 18mm; } }

.sec { display: flow-root; padding-left: 154px; margin-top: 30px; }
.sec > .rule { margin-left: -154px; border-top: 2px solid #000; height: 10px; break-after: avoid; }
.sec > .rail { float: left; width: 128px; margin-left: -154px; }
.sec:first-child { margin-top: 0; }
.sec > .rail h2 { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 18px; line-height: 1.12; font-weight: 700; letter-spacing: -.3px; margin: 0 0 8px; }
.sec > .rail p { font-size: 11px; line-height: 1.4; color: #555; margin: 0 0 6px; }
.sec > .main { min-width: 0; }
p { margin: 0 0 9px; }
.big { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 20px; line-height: 1.3; font-weight: 500; letter-spacing: -.2px; margin: 0 0 14px; }
h3 { font-size: 12.5px; font-weight: 700; margin: 20px 0 8px; break-after: avoid; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-size: 11px; font-weight: 600; color: #555; padding: 0 10px 5px 0; border-bottom: 1px solid #000; vertical-align: bottom; }
td { padding: 6px 10px 6px 0; border-bottom: 1px solid #DADDE2; vertical-align: top; }
th.r, td.r { text-align: right; padding-right: 0; padding-left: 10px; white-space: nowrap; }
tr { break-inside: avoid; }
tr.total td { font-weight: 700; border-top: 1px solid #000; border-bottom: 3px double #000; }
tr.soft td { color: #555; font-size: 11.5px; border-bottom: 0; }
.d { font-size: 11px; color: #555; line-height: 1.4; overflow-wrap: anywhere; }
.mark { display: inline-block; width: 10px; height: 10px; vertical-align: -1px; margin-right: 6px; }
.levels td { padding: 8px 10px 8px 0; }
.levels .n { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 22px; font-weight: 700; line-height: 1; width: 40px; }
.levels .l { width: 92px; font-weight: 600; white-space: nowrap; }
.bars { display: grid; grid-template-columns: 132px 1fr 62px 40px; column-gap: 10px; row-gap: 7px; align-items: center; }
.bars .t { background: #E9ECFB; height: 12px; }
.bars .t i { display: block; height: 100%; background: ${BLUE}; border-radius: 0 4px 4px 0; }
.bars .v { text-align: right; font-weight: 600; }
.bars .p { text-align: right; color: #555; font-size: 11.5px; }
.issue { display: grid; grid-template-columns: 92px 1fr; column-gap: 16px; padding: 13px 0 14px; border-bottom: 1px solid #DADDE2; break-inside: avoid; }
.issue:first-of-type { padding-top: 2px; }
.issue .who { font-size: 11.5px; line-height: 1.35; }
.issue .who b { display: block; font-weight: 700; }
.issue .who .id { color: #555; }
.issue .who .cost { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 22px; font-weight: 700; letter-spacing: -.5px; line-height: 1; margin-top: 12px; }
.issue .who .cap { font-size: 10.5px; color: #555; line-height: 1.3; margin-top: 3px; }
.issue h4 { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 15.5px; font-weight: 600; line-height: 1.25; letter-spacing: -.1px; margin: 0 0 4px; }
.issue p { margin: 0 0 6px; }
.issue p:last-child { margin: 0; }
.path { font-size: 11px; color: #555; word-break: break-all; }
.fix b { color: ${BLUE}; }
.none { font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 16px; font-weight: 500; }
ol.first { margin: 0; padding: 0; list-style: none; counter-reset: n; }
ol.first li { counter-increment: n; display: grid; grid-template-columns: 30px 1fr; padding: 8px 0; border-bottom: 1px solid #DADDE2; break-inside: avoid; }
ol.first li::before { content: counter(n); font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 19px; font-weight: 700; line-height: 1.1; color: ${BLUE}; }
.kv td:first-child { width: 116px; font-weight: 600; }
.gap { background: #FFF3D1; padding: 9px 12px; margin: 0 0 14px; font-size: 11.5px; }
svg text { font-family: 'Instrument Sans', 'Segoe UI', Arial, sans-serif; }
`;

const mark = (s: Severity) => `<i class="mark" style="background:${STATUS[s]}"></i>`;

function issue(f: Finding, id: string): string {
  const where = [`${f.file}:${f.line}`, ...(f.routes ?? []).filter((x) => x !== f.file).slice(0, 5)];
  const more = (f.routes?.length ?? 0) > 6 ? `, and ${f.routes!.length - 6} more` : '';
  const drain = f.drainPerHourUsd && f.drainPerHourUsd >= 1;
  return `<div class="issue"><div class="who"><b>${mark(f.severity)}${LEVEL[f.severity]}</b><span class="id">${id}</span>${drain ? `<div class="cost">${money(f.drainPerHourUsd!)}</div><div class="cap">an hour if one script calls it ${DRAIN_RPS} times a second</div>` : ''}</div>
<div><h4>${esc(f.title)}</h4><p class="path">${where.map(esc).join('<br>')}${esc(more)}</p><p>${esc(f.detail)}</p>${f.caveat ? `<p class="d">${esc(f.caveat)}</p>` : ''}<p class="fix"><b>Fix</b> ${esc(f.fix)}</p></div></div>`;
}

/** Findings that share a title and a fix, in the order they came. */
function groups(list: Finding[]): Finding[][] {
  const out: Finding[][] = [];
  for (const f of list) {
    const g = out.find((x) => x[0].title === f.title && x[0].fix === f.fix && x[0].severity === f.severity && (x[0].routes?.length ?? 0) <= 1 && (f.routes?.length ?? 0) <= 1);
    if (g) g.push(f); else out.push([f]);
  }
  return out;
}

const span = (ids: string[]) => (ids.length > 1 ? `${ids[0]} to ${ids[ids.length - 1]}` : ids[0]);

function issueGroup(g: Finding[], id: (f: Finding) => string): string {
  if (g.length === 1) return issue(g[0], id(g[0]));
  const split = (d: string) => { const i = d.indexOf(' Priced on '); return i < 0 ? [d, ''] : [d.slice(0, i), d.slice(i + 1)]; };
  const common = split(g[0].detail)[0];
  if (g.some((f) => split(f.detail)[0] !== common)) return g.map((f) => issue(f, id(f))).join('\n');
  const top = Math.max(...g.map((f) => f.drainPerHourUsd ?? 0));
  const f0 = g[0];
  return `<div class="issue"><div class="who"><b>${mark(f0.severity)}${LEVEL[f0.severity]}</b><span class="id">${span(g.map(id))}</span>${top >= 1 ? `<div class="cost">${money(top)}</div><div class="cap">an hour at worst, if one script calls it ${DRAIN_RPS} times a second</div>` : ''}</div>
<div><h4>${esc(f0.title)} <span style="font-weight:400;color:#555">in ${g.length} places</span></h4><p>${esc(common)}</p>
<table class="grp"><tr><th></th><th>Where</th>${top >= 1 ? '<th class="r">Worst case an hour</th>' : ''}</tr>
${g.map((f) => `<tr><td class="id">${id(f)}</td><td><span class="path">${esc(f.file)}:${f.line}</span>${split(f.detail)[1] ? `<div class="d">${esc(split(f.detail)[1])}</div>` : ''}</td>${top >= 1 ? `<td class="r c">${f.drainPerHourUsd ? money(f.drainPerHourUsd) : ''}</td>` : ''}</tr>`).join('\n')}</table>
${f0.caveat ? `<p class="d">${esc(f0.caveat)}</p>` : ''}<p class="fix"><b>Fix</b> ${esc(f0.fix)}</p></div></div>`;
}

/** Log scale of active users with a marker where each free plan runs out. */
function runway(r: Report): string {
  const W = 520, L = 6, R = 6, axisY = 76;
  const lo = Math.min(r.scales[0], ...r.cliffs.map((c) => c.users)) * 0.8;
  const hi = Math.max(r.scales[r.scales.length - 1], ...r.cliffs.map((c) => c.users)) * 1.25;
  const x = (n: number) => L + ((Math.log10(n) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) * (W - L - R);
  const ticks = r.scales.map((n) => `<line x1="${x(n)}" x2="${x(n)}" y1="${axisY}" y2="${axisY + 5}" stroke="#000"/><text x="${x(n)}" y="${axisY + 18}" font-size="10.5" fill="#555" text-anchor="middle">${count(n)}</text>`).join('');
  const rows = [12, 32, 52];
  const marks = r.cliffs.slice(0, 6).map((c, i) => {
    const cx = x(c.users), y = rows[i % rows.length];
    const anchor = cx > W * 0.6 ? 'end' : 'start';
    const tx = anchor === 'end' ? cx - 7 : cx + 7;
    return `<line x1="${cx}" x2="${cx}" y1="${y - 8}" y2="${axisY}" stroke="${BLUE}" stroke-width="1.5"/><circle cx="${cx}" cy="${axisY}" r="4.5" fill="${BLUE}" stroke="#fff" stroke-width="2"/><text x="${tx}" y="${y}" font-size="11.5" fill="#000" text-anchor="${anchor}"><tspan font-weight="700">${esc(c.name)}</tspan> at ${count(c.users)} users (${esc(metricName(c.metric))})</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} 100" width="100%" role="img" aria-label="Active users at which each free plan runs out"><line x1="${L}" x2="${W - R}" y1="${axisY}" y2="${axisY}" stroke="#000" stroke-width="1"/>${ticks}${marks}</svg>`;
}

export function renderHtml(r: Report, projectName: string, version: string): string {
  const typical = r.costs.typical;
  const sum = (row: { usd: number | null }[]) => row.reduce((s, c) => s + (c.usd ?? 0), 0);
  const totals = r.scales.map((_, k) => sum(typical[k]));
  const last = r.scales.length - 1;
  const bill = r.findings.filter((f) => !f.area || f.area === 'bill');
  const system = r.findings.filter((f) => f.area && f.area !== 'bill');
  const by = (lv: Severity) => r.findings.filter((f) => f.severity === lv);
  const priced = r.services.filter((s) => s.service?.plans || s.service?.models);
  const hasBill = priced.length > 0;
  const worst = bill.filter((f) => f.drainPerHourUsd).sort((a, b) => b.drainPerHourUsd! - a.drainPerHourUsd!)[0];
  const serious = by('critical').length + by('high').length;
  const num = new Map<Finding, string>();
  bill.forEach((f, i) => num.set(f, `C${i + 1}`));
  system.forEach((f, i) => num.set(f, `S${i + 1}`));
  const ranked = [...(typical[last] ?? [])].filter((c) => (c.usd ?? 0) > 0).sort((a, b) => b.usd! - a.usd!);
  const a = r.profile;
  const order = groups(r.findings).slice(0, 8);

  // Cover: the bill at each size, set in type that grows with it.
  const ems = (t: string) => [...t].reduce((w, ch) => w + (ch === ',' || ch === '.' ? 0.27 : 0.56), 0);
  const top = Math.min(236, Math.floor(650 / ems(money(totals[last] ?? 0))));
  const sizes = [0.17, 0.28, 0.5, 1].slice(-r.scales.length).map((k) => Math.max(26, Math.round(top * k)));
  const ladder = hasBill
    ? r.scales.map((n, k) => `<div><span>A month at ${count(n)} users</span><b style="font-size:${sizes[k] ?? 30}px">${money(totals[k])}</b></div>`).join('')
    : `<div><span>${r.findings.length === 1 ? 'Issue' : 'Issues'} found</span><b style="font-size:220px">${r.findings.length}</b></div>`;
  const issuesLine = !r.findings.length ? 'No issues found by these checks.'
    : serious ? `${r.findings.length} ${r.findings.length === 1 ? 'issue' : 'issues'} found, ${serious} of them serious.`
      : `${r.findings.length} ${r.findings.length === 1 ? 'issue' : 'issues'} found, none serious.`;

  const sec = (title: string, note: string, body: string) => `<section class="sec"><div class="rule"></div><div class="rail"><h2>${title}</h2>${note}</div><div class="main">${body}</div></section>`;

  const short = sec('In short', '', `
<p class="big">${hasBill ? `Running this costs about ${money(totals[0])} a month at ${count(r.scales[0])} users and ${money(totals[last])} at ${count(r.scales[last])}.${ranked[0] ? ` ${esc(ranked[0].name)} is ${Math.round((ranked[0].usd! / totals[last]) * 100)}% of that.` : ''}` : 'No paid services were recognised, so there is no bill to estimate.'}${r.cliffs[0] ? ` The free plans last until about ${count(r.cliffs[0].users)} users.` : ''}</p>
${r.warnings.map((w) => `<p class="gap"><b>Not everything was read.</b> ${esc(w)}</p>`).join('')}
<table class="levels">${LEVELS.map((s) => `<tr><td class="n">${by(s).length}</td><td class="l">${mark(s)}${LEVEL[s]}</td><td class="d">${by(s).length ? esc([...new Set(by(s).map((f) => f.title))].slice(0, 4).join('; ')) + (new Set(by(s).map((f) => f.title)).size > 4 ? '; and more' : '') : 'None'}</td></tr>`).join('')}</table>
${serious ? '<p style="margin-top:10px">Fix the critical and high items before the system takes real users or real money.</p>' : ''}`);

  const billSec = !hasBill ? '' : sec('The bill', `<p>US dollars a month under typical use, by number of monthly active users.</p><p>Each service is priced on the cheapest published plan that covers the usage.</p>`, `
<table><tr><th>Service</th>${r.scales.map((n) => `<th class="r">${count(n)} users</th>`).join('')}</tr>
${typical[0].map((svc, i) => `<tr><td>${esc(svc.name)}</td>${r.scales.map((_, k) => `<td class="r">${money(typical[k][i].usd)}</td>`).join('')}</tr>`).join('\n')}
<tr class="total"><td>Total a month</td>${totals.map((t) => `<td class="r">${money(t)}</td>`).join('')}</tr>
<tr class="soft"><td>Light to heavy use</td>${r.scales.map((_, k) => `<td class="r">${money(sum(r.costs.light[k]))} to ${money(sum(r.costs.heavy[k]))}</td>`).join('')}</tr>
<tr class="soft"><td>Per user</td>${totals.map((t, k) => `<td class="r">$${(t / r.scales[k]).toFixed(t / r.scales[k] < 1 ? 3 : 2)}</td>`).join('')}</tr></table>
${ranked.length ? `<h3>Where the money goes at ${count(r.scales[last])} users</h3>
<div class="bars">${ranked.slice(0, 8).map((c) => `<span>${esc(c.name)}</span><span class="t"><i style="width:${Math.max(0.6, (c.usd! / ranked[0].usd!) * 100)}%"></i></span><span class="v">${money(c.usd)}</span><span class="p">${Math.round((c.usd! / totals[last]) * 100)}%</span>`).join('')}</div>` : ''}
${r.cliffs.length ? `<h3>When the free plans run out</h3>${runway(r)}<p class="d">On most free plans the service stops or is paused at the limit. It does not start billing by itself.</p>` : ''}`);

  const stack = !r.services.length ? '' : sec('What it pays for', '<p>The paid services found in the code, and the plan each needs at the largest size.</p>', `
<table style="table-layout:fixed"><tr><th style="width:29%">Service</th><th style="width:13%">Used for</th><th style="width:17%">Plan at ${count(r.scales[last])}</th><th>Notes</th></tr>
${r.services.map((s) => {
    const c = typical[last]?.find((x) => x.id === s.detected.id);
    const notes = [c?.top ? `Main cost: ${metricName(c.top)}` : '', c?.note ?? '', s.service?.notes ?? ''].filter(Boolean).map(sentence).join(' ');
    return `<tr><td><b>${esc(s.service?.name ?? s.detected.id)}</b><div class="d">${s.detected.assumed ? 'Assumed: ' : ''}${esc(s.detected.evidence[0])}</div></td><td>${esc(USED_FOR[s.service?.category ?? ''] ?? '')}</td><td>${esc(c?.plan ?? 'Not priced')}</td><td class="d">${esc(notes)}</td></tr>`;
  }).join('\n')}</table>`);

  const billRisk = sec('Who can run up the bill', `<p>Places where a paid service can be triggered by someone who should not be able to, or with no limit.</p>${worst ? `<p>The figure under each level is the worst case per hour.</p>` : ''}`,
    bill.length ? groups(bill).map((g) => issueGroup(g, (f) => num.get(f)!)).join('\n') : '<p class="none">No exposure was found by these checks.</p>');
  const other = sec('Other issues', '<p>Problems common in applications built quickly with AI coding tools.</p>',
    system.length ? groups(system).map((g) => issueGroup(g, (f) => num.get(f)!)).join('\n') : '<p class="none">None found by these checks.</p>');
  const first = !order.length ? '' : sec('Fix first', '<p>In order of how much is at stake.</p>', `
<ol class="first">${order.map((g) => `<li><div><b>${esc(g[0].title)}</b> <span class="d">${span(g.map((f) => num.get(f)!))}, ${LEVEL[g[0].severity].toLowerCase()}</span><br>${esc(g[0].fix)}</div></li>`).join('\n')}</ol>
${groups(r.findings).length > order.length ? `<p class="d" style="margin-top:8px">The other ${groups(r.findings).length - order.length} items follow in the order listed above.</p>` : ''}`);
  const method = sec('How this was made', `<p>Stima ${esc(version)}</p>`, `
<table class="kv">
<tr><td>What was read</td><td>${count(r.filesRead)} source and configuration files (JavaScript, TypeScript, SQL). Environment files were read for variable names only. No secret value is stored or shown here.</td></tr>
<tr><td>A typical user</td><td>${a.sessions} visits a month. ${a.pageViews} page views and ${a.apiCalls} backend calls per visit. ${a.aiCalls} AI requests per visit of ${count(a.tokensIn)} tokens in and ${count(a.tokensOut)} out. ${a.emails} emails and ${a.fileMbPerUser} MB of stored files a month.</td></tr>
<tr><td>The bill</td><td>An order of magnitude, not a quote. It depends on how users behave. Replace the typical-user figures with measured ones when you have them.</td></tr>
<tr><td>The issues</td><td>Found by matching patterns in the code without running it. A listed issue may be protected in a way the checks do not recognise, and a real problem may be missed. This does not replace a security audit.</td></tr>
</table>
${priced.length ? `<h3>Price sources</h3><table><tr><th>Service</th><th>Page</th><th class="r">Read on</th></tr>
${priced.map((s) => `<tr><td>${esc(s.service!.name)}</td><td class="path">${esc(s.service!.pricingUrl)}</td><td class="r">${esc(s.service!.checked)}</td></tr>`).join('\n')}</table>` : ''}`);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cost and risk review: ${esc(projectName)}</title><style>${fontFaces()}${CSS}@page { @bottom-left { content: "Stima  /  ${projectName.replace(/[^\w .-]/g, '')}"; } }</style></head><body>

<div class="cover">
  <div class="row"><span><b>Stima</b>Cost and risk review</span><span>${esc(r.generated)}</span></div>
  <h1>${esc(projectName)}</h1>
  <div class="ladder">${ladder}</div>
  <div class="foot">
    <div class="q">${issuesLine}${worst ? ` The costliest gap could burn ${money(worst.drainPerHourUsd!)} an hour.` : ''}</div>
    <div class="s">${count(r.filesRead)} files read.<br>${hasBill ? `Prices as published on ${esc(r.pricesChecked)}.<br>` : ''}Figures are estimates under typical use. See the last section for how they were made.</div>
  </div>
</div>

<div class="body">
${short}
${billSec}
${stack}
${billRisk}
${other}
${first}
${method}
</div>
</body></html>
`;
}
