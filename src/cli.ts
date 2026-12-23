#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PROFILES, estimate, freeTierCliff, type Intensity, type Profile } from './cost.js';
import { detect } from './detect.js';
import { findExposure } from './exposure.js';
import { scan, stripJsonComments } from './files.js';
import { renderMarkdown, renderTerminal, type Report } from './report.js';
import type { Service, Severity } from './types.js';

const HELP = `billshock - what will this app cost to run, and who can run up the bill?

Usage:  billshock [folder] [options]

Options:
  --users 100,1000,10000   user counts to estimate (default 100,1000,10000,100000)
  --json                   print the full result as JSON
  --md <file>              also write a Markdown report
  --fail-on <level>        exit 1 when a finding of this level or worse exists
                           (critical, high, medium, low)
  --no-color               plain text output
  -h, --help               show this help

Config: put billshock.config.json in the folder to change the assumptions, for example
  { "profile": { "aiCalls": 10 }, "plans": { "supabase": "pro" }, "models": { "openai": "gpt-6-luna" } }
`;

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
    findings: findExposure(s, det, catalog.services),
    profile: { ...PROFILES.typical, ...cfg.profile },
  };
}

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      users: { type: 'string' }, json: { type: 'boolean' }, md: { type: 'string' },
      'fail-on': { type: 'string' }, 'no-color': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) { process.stdout.write(HELP); return; }
  const dir = resolve(positionals[0] ?? '.');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    process.stderr.write(`billshock: ${dir} is not a folder\n`);
    process.exit(2);
  }
  let cfg: Config = {};
  const cfgPath = join(dir, 'billshock.config.json');
  if (existsSync(cfgPath)) {
    try { cfg = JSON.parse(stripJsonComments(readFileSync(cfgPath, 'utf8'))); }
    catch (e) { process.stderr.write(`billshock: could not read billshock.config.json: ${(e as Error).message}\n`); process.exit(2); }
  }
  if (values.users) {
    const list = values.users.split(',').map((x) => Number(x.trim().replace(/_/g, '')));
    if (list.some((n) => !Number.isFinite(n) || n <= 0)) { process.stderr.write('billshock: --users takes positive numbers, for example 100,1000\n'); process.exit(2); }
    cfg.users = list;
  }
  const levels: Severity[] = ['critical', 'high', 'medium', 'low'];
  const failOn = values['fail-on'] as Severity | undefined;
  if (failOn && !levels.includes(failOn)) { process.stderr.write(`billshock: --fail-on takes one of ${levels.join(', ')}\n`); process.exit(2); }

  const report = analyse(dir, cfg);
  if (values.md) writeFileSync(resolve(values.md), renderMarkdown(report));
  if (values.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  else process.stdout.write(renderTerminal(report, !values['no-color'] && process.stdout.isTTY === true && !process.env.NO_COLOR));
  if (failOn && report.findings.some((f) => levels.indexOf(f.severity) <= levels.indexOf(failOn))) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
