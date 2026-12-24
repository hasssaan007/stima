#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderHtml } from './html.js';
import { PROFILES, estimate, freeTierCliff, type Intensity, type Profile } from './cost.js';
import { detect } from './detect.js';
import { findExposure } from './exposure.js';
import { findSystemIssues } from './health.js';
import { findEnvIssues, writeEnvExample } from './env.js';
import { scan, stripJsonComments } from './files.js';
import { renderFixes, renderMarkdown, renderTerminal, type Report } from './report.js';
import type { Service, Severity } from './types.js';

const HELP = `stima - what will this app cost to run, and who can run up the bill?

Usage:  stima [folder] [options]

Options:
  --users 100,1000,10000   user counts to estimate (default 100,1000,10000,100000)
  --json                   print the full result as JSON
  --report <file>          write a formal review document; the file name decides the
                           format: review.pdf or review.html
  --md <file>              also write a Markdown report
  --fix <file>             write the fixes as a task list to paste into an AI coding
                           assistant, for example --fix stima-fixes.md
  --env-example <file>     write the environment variable names the code reads to an
                           example file (names only, never values); an existing
                           file is topped up, not replaced
  --fail-on <level>        exit 1 when a finding of this level or worse exists
                           (critical, high, medium, low)
  --no-color               plain text output
  -h, --help               show this help

Config: put stima.config.json in the folder to change the assumptions, for example
  { "profile": { "aiCalls": 10 }, "plans": { "supabase": "pro" }, "models": { "openai": "gpt-6-luna" } }
`;

const LEVELS: Severity[] = ['critical', 'high', 'medium', 'low'];
const VERSION = '0.5.0';

/** A Chromium-based browser that can print a page to PDF, if one is installed. */
function findBrowser(): string | null {
  const env = process.env.STIMA_BROWSER;
  if (env && existsSync(env)) return env;
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter((x): x is string => !!x);
  const fixed = [
    ...pf.flatMap((d) => [join(d, 'Google/Chrome/Application/chrome.exe'), join(d, 'Microsoft/Edge/Application/msedge.exe')]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium',
  ];
  return fixed.find((p) => existsSync(p)) ?? null;
}

export function projectName(dir: string): string {
  let name = basename(dir);
  try { name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name || name; } catch { /* folder name is fine */ }
  return name;
}

/** Writes the review as HTML, or as PDF when the name ends in .pdf. Returns a message for the user. */
export function writeReport(report: Report, dir: string, target: string): string {
  const name = projectName(dir);
  const html = renderHtml(report, name, VERSION);
  const out = resolve(target);
  if (!/\.pdf$/i.test(out)) { writeFileSync(out, html); return `Review written to ${out}`; }
  const htmlPath = out.replace(/\.pdf$/i, '.html');
  writeFileSync(htmlPath, html);
  const browser = findBrowser();
  if (!browser) return `No Chrome or Edge was found to make the PDF. The review is at ${htmlPath}: open it and print to PDF.`;
  spawnSync(browser, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${out}`, pathToFileURL(htmlPath).href], { timeout: 90000, stdio: 'ignore' });
  return existsSync(out) && statSync(out).size > 1000 ? `Review written to ${out}` : `The browser did not produce a PDF. The review is at ${htmlPath}: open it and print to PDF.`;
}

export interface Config {
  users?: number[];
  profile?: Partial<Profile>;
  plans?: Record<string, string>;
  models?: Record<string, string>;
}

export function loadCatalog(): { checked: string; services: Service[] } {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [join(here, '../data/prices.json'), join(here, '../../data/prices.json')]) {
    if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8'));
  }
  throw new Error('Price data file is missing from the installation.');
}

export function analyse(dir: string, cfg: Config = {}): Report {
  const catalog = loadCatalog();
  const s = scan(dir);
  const det = detect(s, catalog.services);
  const scales = cfg.users?.length ? cfg.users : [100, 1000, 10000, 100000];
  const costs = {} as Report['costs'];
  for (const k of ['light', 'typical', 'heavy'] as Intensity[]) {
    const profile = { ...PROFILES[k], ...cfg.profile };
    costs[k] = scales.map((n) => estimate(n, profile, det, catalog.services, cfg));
  }
  const cliffs: Report['cliffs'] = [];
  for (const d of det.services) {
    const svc = catalog.services.find((x) => x.id === d.id);
    const c = svc && !cfg.plans?.[svc.id] ? freeTierCliff(svc, det, catalog.services) : null;
    if (c && svc) cliffs.push({ name: svc.name, ...c });
  }
  cliffs.sort((a, b) => a.users - b.users);
  const warnings = [...det.unsupported];
  if (s.unread.size) warnings.push(`${[...s.unread].join(', ')} code was found and not read. Only JavaScript and TypeScript are checked in this version, so services and risks in that code are missing below.`);
  return {
    dir, pricesChecked: catalog.checked, scales, costs, cliffs, warnings,
    services: det.services.map((d) => ({ detected: d, service: catalog.services.find((x) => x.id === d.id) })),
    findings: [...findExposure(s, det, catalog.services), ...findSystemIssues(s, det), ...findEnvIssues(s)].sort((x, y) => LEVELS.indexOf(x.severity) - LEVELS.indexOf(y.severity)),
    generated: ((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date()),
    filesRead: s.files.length,
    profile: { ...PROFILES.typical, ...cfg.profile },
  };
}

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      users: { type: 'string' }, json: { type: 'boolean' }, md: { type: 'string' }, report: { type: 'string' }, fix: { type: 'string' }, 'env-example': { type: 'string' },
      'fail-on': { type: 'string' }, 'no-color': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) { process.stdout.write(HELP); return; }
  const dir = resolve(positionals[0] ?? '.');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    process.stderr.write(`stima: ${dir} is not a folder\n`);
    process.exit(2);
  }
  let cfg: Config = {};
  const cfgPath = join(dir, 'stima.config.json');
  if (existsSync(cfgPath)) {
    try { cfg = JSON.parse(stripJsonComments(readFileSync(cfgPath, 'utf8'))); }
    catch (e) { process.stderr.write(`stima: could not read stima.config.json: ${(e as Error).message}\n`); process.exit(2); }
  }
  if (values.users) {
    const list = values.users.split(',').map((x) => Number(x.trim().replace(/_/g, '')));
    if (list.some((n) => !Number.isFinite(n) || n <= 0)) { process.stderr.write('stima: --users takes positive numbers, for example 100,1000\n'); process.exit(2); }
    cfg.users = list;
  }
  const levels = LEVELS;
  const failOn = values['fail-on'] as Severity | undefined;
  if (failOn && !levels.includes(failOn)) { process.stderr.write(`stima: --fail-on takes one of ${levels.join(', ')}\n`); process.exit(2); }

  const report = analyse(dir, cfg);
  if (values.md) writeFileSync(resolve(values.md), renderMarkdown(report));
  let reportMsg = values.report ? writeReport(report, dir, values.report) : '';
  if (values.fix) { writeFileSync(resolve(values.fix), renderFixes(report, projectName(dir))); reportMsg += `${reportMsg ? '\n' : ''}Fix list written to ${resolve(values.fix)}`; }
  if (values['env-example']) reportMsg += `${reportMsg ? '\n' : ''}${writeEnvExample(scan(dir), resolve(values['env-example']))}`;
  if (values.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  else process.stdout.write(renderTerminal(report, !values['no-color'] && process.stdout.isTTY === true && !process.env.NO_COLOR));
  if (reportMsg) process.stderr.write(reportMsg + '\n');
  if (failOn && report.findings.some((f) => levels.indexOf(f.severity) <= levels.indexOf(failOn))) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
