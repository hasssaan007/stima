import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { inComment, lineOf, type Scan } from './files.js';
import type { Finding } from './types.js';

export interface EnvVar {
  name: string;
  uses: { file: string; line: number }[];
  /** Environment files that list the name. */
  listed: string[];
  /** Every use has a default (|| or ??) on the same line. */
  fallback: boolean;
  /** Shipped to the browser or the device because of its prefix. */
  isPublic: boolean;
}

const EXAMPLE = /\.(example|sample|template|dist)$/;
const PUBLIC = /^(NEXT_PUBLIC_|EXPO_PUBLIC_|VITE_|PUBLIC_|REACT_APP_|NUXT_PUBLIC_|GATSBY_)/;
/** Set by the runtime or the host, so nobody has to write them down. */
const BUILT_IN = /^(NODE_ENV|CI|PORT|HOST|HOSTNAME|HOME|PATH|PWD|TZ|USER|TMPDIR|TEMP|DEBUG|NO_COLOR|FORCE_COLOR|MODE|DEV|PROD|SSR|BASE_URL|NEXT_RUNTIME|NEXT_PHASE|VERCEL|VERCEL_.+|NEXT_PUBLIC_VERCEL_.+|NETLIFY|NETLIFY_.+|URL|DEPLOY_URL|DEPLOY_PRIME_URL|CONTEXT|CF_PAGES|CF_PAGES_.+|RENDER|RENDER_.+|RAILWAY_.+|FLY_.+|AWS_REGION|AWS_LAMBDA_.+|LAMBDA_TASK_ROOT|GITHUB_.+|RUNNER_.+|EAS_BUILD.*|DENO_.+|npm_.+|K_SERVICE|GCLOUD_PROJECT|FUNCTIONS_EMULATOR|JEST_WORKER_ID|VITEST|EXPO_OS|COMSPEC|APPDATA|LOCALAPPDATA|PROGRAMFILES|ProgramFiles|USERPROFILE|SystemRoot|SYSTEMROOT|OS|SHELL|TERM|LANG|EDITOR|CHROME|CHROME_PATH|XDG_.+)$/;
/** Supabase puts these into every edge function by itself. */
const SUPABASE_GIVEN = /^SUPABASE_(URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL)$/;
const SKIP_PATH = /(^|\/)(__tests__|tests?|e2e|spec|scripts?|examples?|fixtures?|mocks?)\/|\.(test|spec)\.[a-z]+$|(^|\/)[a-z.-]+\.config\.[a-z]+$/i;
const USES = [
  /\bprocess\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /\bprocess\.env\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g,
  /\bimport\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /\bDeno\.env\.get\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\)/g,
];
const DESTRUCTURE = /\{([^{}]+)\}\s*=\s*(?:process\.env|import\.meta\.env)\b/g;

export function readEnv(scan: Scan): EnvVar[] {
  const vars = new Map<string, EnvVar & { plain: boolean }>();
  const add = (name: string, file: string, line: number, hasDefault: boolean) => {
    if (BUILT_IN.test(name) || (SUPABASE_GIVEN.test(name) && /(^|\/)supabase\/functions\//.test(file))) return;
    let v = vars.get(name);
    if (!v) vars.set(name, v = { name, uses: [], listed: [], fallback: false, isPublic: PUBLIC.test(name), plain: false });
    if (v.uses.length < 20) v.uses.push({ file, line });
    if (!hasDefault) v.plain = true;
  };
  for (const f of scan.files) {
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|astro)$/.test(f.rel) || SKIP_PATH.test(f.rel)) continue;
    for (const re of USES) {
      re.lastIndex = 0;
      for (let m; (m = re.exec(f.text));) {
        if (inComment(f.text, m.index)) continue;
        const end = f.text.indexOf('\n', m.index);
        const rest = f.text.slice(m.index + m[0].length, end < 0 ? undefined : end);
        add(m[1], f.rel, lineOf(f.text, m.index), /^\s*[!)]*\s*(\|\||\?\?)/.test(rest));
      }
    }
    DESTRUCTURE.lastIndex = 0;
    for (let m; (m = DESTRUCTURE.exec(f.text));) {
      if (inComment(f.text, m.index)) continue;
      for (const part of m[1].split(',')) {
        const n = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(:[^=]*)?(=)?/.exec(part);
        if (n) add(n[1], f.rel, lineOf(f.text, m.index), !!n[3]);
      }
    }
  }
  for (const e of scan.envNames) {
    const v = vars.get(e.name);
    if (v && !v.listed.includes(e.file)) v.listed.push(e.file);
  }
  return [...vars.values()].map(({ plain, ...v }) => ({ ...v, fallback: !plain })).sort((a, b) => a.name.localeCompare(b.name));
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return row[b.length];
}

/** A listed name that looks like the one the code asks for: a typo, or a missing or extra word. */
function near(name: string, listed: string[]): string | undefined {
  return listed.find((l) => l !== name && (distance(l, name) <= 2 || ((l.startsWith(name + '_') || name.startsWith(l + '_')) && Math.abs(l.length - name.length) <= 8)));
}

const names = (list: EnvVar[]) => list.slice(0, 12).map((v) => v.name).join(', ') + (list.length > 12 ? `, and ${list.length - 12} more` : '');
const files = (list: EnvVar[]) => [...new Set(list.map((v) => `${v.uses[0].file}:${v.uses[0].line}`))].slice(0, 8);

export function findEnvIssues(scan: Scan): Finding[] {
  const out: Finding[] = [];
  const vars = readEnv(scan);
  if (!vars.length) return out;
  const envFiles = [...new Set(scan.envNames.map((e) => e.file))];
  const real = envFiles.filter((f) => !EXAMPLE.test(f));
  const examples = envFiles.filter((f) => EXAMPLE.test(f));
  const allListed = [...new Set(scan.envNames.map((e) => e.name))];

  // 1. The code asks for a name no file has, and a file has a name that is almost the same.
  // Names that are simply absent are left to the next check: many live only on the host, and that is fine.
  if (real.length) {
    const off = vars.filter((v) => !v.listed.length).map((v) => ({ v, hint: near(v.name, allListed) })).filter((x) => x.hint);
    for (const { v, hint } of off.slice(0, 6)) {
      out.push({
        rule: 'env-mismatch', area: 'upkeep', severity: 'medium',
        title: `Code reads ${v.name}, but the environment file has ${hint}`,
        file: v.uses[0].file, line: v.uses[0].line,
        detail: `No environment file in the project lists ${v.name}. ${hint} is listed and looks like the same setting under another name. If so, ${v.name} is undefined when this code runs${v.fallback ? ' and the default is used instead' : ''}.`,
        fix: 'Make the code and the environment file use the same name. If they are two different settings, add the missing one.',
      });
    }
  }

  // 2. Nothing in the repository tells the next person, or the host, which names are needed.
  const inExample = new Set(scan.envNames.filter((e) => EXAMPLE.test(e.file)).map((e) => e.name));
  const undocumented = vars.filter((v) => !inExample.has(v.name));
  if (undocumented.length) {
    out.push({
      rule: 'env-undocumented', area: 'upkeep', severity: 'low',
      title: examples.length ? `${undocumented.length} environment ${undocumented.length === 1 ? 'variable is' : 'variables are'} missing from ${examples[0]}` : `No .env.example lists the ${vars.length} environment ${vars.length === 1 ? 'variable' : 'variables'} the app needs`,
      file: examples[0] ?? undocumented[0].uses[0].file, line: examples.length ? 1 : undocumented[0].uses[0].line,
      detail: `The code reads ${names(undocumented)}. ${examples.length ? 'The example file does not list them' : 'No example file lists them'}, so a new deploy or a new teammate finds out one crash at a time.`,
      fix: `Run stima with --env-example ${examples[0] ?? '.env.example'} to write the missing names. It writes names only, never values.`,
    });
  }
  return out;
}

/** Writes or tops up an example environment file with the names the code reads. Never writes a value. */
export function writeEnvExample(scan: Scan, target: string): string {
  const vars = readEnv(scan);
  let old = '';
  if (existsSync(target)) old = readFileSync(target, 'utf8');
  const have = new Set(old.split(/\r?\n/).map((l) => /^\s*#?\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1]).filter(Boolean));
  const missing = vars.filter((v) => !have.has(v.name));
  if (!missing.length) return `${target} already lists every environment variable the code reads (${vars.length}).`;
  const block = (title: string, list: EnvVar[]) => !list.length ? '' : `\n# ${title}\n${list.map((v) => `# used in ${v.uses[0].file}${v.uses.length > 1 ? ` and ${v.uses.length - 1} more ${v.uses.length === 2 ? 'place' : 'places'}` : ''}${v.fallback ? ' (has a default)' : ''}\n${v.name}=\n`).join('')}`;
  const text = (old ? old.replace(/\s*$/, '\n') : '# Environment variables this app reads. Copy to .env and fill in the values.\n# Written by Stima from the code. Names only: never put real values in this file.\n')
    + block('Server only. Keep these secret.', missing.filter((v) => !v.isPublic))
    + block('Public. These are shipped to the browser or the device, so never put a secret here.', missing.filter((v) => v.isPublic));
  writeFileSync(target, text);
  return `${old ? 'Added' : 'Wrote'} ${missing.length} ${missing.length === 1 ? 'name' : 'names'} to ${target}`;
}
