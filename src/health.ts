import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Detection } from './detect.js';
import type { Scan } from './files.js';
import { inComment, lineOf } from './files.js';
import type { Finding, Severity } from './types.js';

interface KeyShape { name: string; re: RegExp; severity: Severity; note?: string }

const KEYS: KeyShape[] = [
  { name: 'Stripe live secret key', re: /\b[sr]k_live_[0-9a-zA-Z]{16,}/g, severity: 'critical' },
  { name: 'Anthropic API key', re: /\bsk-ant-[\w-]{20,}/g, severity: 'critical' },
  { name: 'OpenAI API key', re: /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g, severity: 'critical' },
  { name: 'Groq API key', re: /\bgsk_[A-Za-z0-9]{30,}/g, severity: 'critical' },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g, severity: 'critical' },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}/g, severity: 'critical' },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, severity: 'high' },
  { name: 'Resend API key', re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, severity: 'critical' },
  { name: 'SendGrid API key', re: /\bSG\.[\w-]{16,}\.[\w-]{16,}/g, severity: 'critical' },
  { name: 'Private key', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----(?:\\n|\s)*[A-Za-z0-9+/=]{40,}/g, severity: 'critical' },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, severity: 'medium',
    note: 'This is normal for Firebase and Maps in a browser or mobile app, but only when the key is restricted to your own site or app in the Google Cloud console. An unrestricted key lets anyone use your quota.' },
];
const PLACEHOLDER = /x{6,}|X{6,}|example|your[_-]|placeholder|dummy|changeme|0{10,}|1234567890/i;
const TEST_PATH = /(^|\/)(tests?|__tests__|e2e|fixtures?|mocks?|examples?|docs?)\/|\.(test|spec)\.[jt]sx?$/;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g;

const mask = (s: string) => s.slice(0, 7) + '...';

/** Problems common in apps built quickly with AI tools, beyond the bill. Pattern checks only. */
export function findSystemIssues(scan: Scan, det: Detection): Finding[] {
  const out: Finding[] = [];
  const code = scan.files.filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|astro)$/.test(f.rel));
  const has = (id: string) => det.services.some((s) => s.id === id);

  // 1. Secrets written into source files.
  for (const f of code) {
    const test = TEST_PATH.test(f.rel);
    for (const k of KEYS) {
      k.re.lastIndex = 0;
      const m = k.re.exec(f.text);
      if (!m || PLACEHOLDER.test(m[0]) || (test && k.severity !== 'critical')) continue;
      const base = `A value shaped like ${/^[AEIOU]/.test(k.name) ? 'an' : 'a'} ${k.name} (${mask(m[0])}) is in this file. `;
      out.push({
        rule: 'secret-in-source', area: 'security', severity: test ? 'low' : k.severity,
        title: `${k.name} written into the code`, file: f.rel, line: lineOf(f.text, m.index),
        detail: base + (test ? 'It is in a test file, so it may be a made-up value. Confirm it is not a real key.' : k.note ?? 'Anyone who can read the repository, or the app bundle if this file ships to users, can use it.'),
        fix: test ? 'If it is real, revoke it at the provider and replace it in the test with an obviously fake value.' : k.note ? 'Restrict the key in the provider console to your domains and app IDs.' : 'Revoke this key at the provider, create a new one, and load it from an environment variable on the server.',
      });
    }
    JWT.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = JWT.exec(f.text))) {
      let role = '';
      try { role = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role ?? ''; } catch { /* not a readable token */ }
      if (role !== 'service_role') continue;
      out.push({
        rule: 'secret-in-source', area: 'security', severity: 'critical',
        title: 'Supabase service role key written into the code', file: f.rel, line: lineOf(f.text, m.index),
        detail: 'This token carries the service_role, which bypasses every row level security rule. Anyone holding it can read and change the whole database.',
        fix: 'Rotate the service role key in the Supabase dashboard and keep the new one only in server-side environment variables.',
      });
      break;
    }
  }

  // 2. Secret files that git would commit.
  const envFiles = [...new Set(scan.envNames.map((e) => e.file))].filter((f) => !/\.(example|sample|template|dist)$/.test(f));
  if (envFiles.length && existsSync(join(scan.root, '.git'))) {
    const ignores = (dir: string) => {
      const p = join(scan.root, dir, '.gitignore');
      return existsSync(p) ? readFileSync(p, 'utf8') : '';
    };
    const exposed = envFiles.filter((f) => {
      const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
      const rules = ignores('') + '\n' + (dir ? ignores(dir) : '');
      return !/^\s*(\*\*\/)?\/?\.env(\*|\.\*|\.local)?\s*$/m.test(rules) && !new RegExp(`^\\s*/?${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm').test(rules);
    });
    if (exposed.length) out.push({
      rule: 'env-not-ignored', area: 'security', severity: 'high', title: 'Secrets file is not ignored by git',
      file: exposed[0], line: 1, routes: exposed,
      detail: 'No .gitignore rule covers this environment file, so git will commit it and the keys inside go wherever the repository goes.',
      fix: 'Add .env to .gitignore. If the file was ever committed, treat every key in it as leaked and rotate them.',
    });
  }

  // 3. Supabase tables without row level security.
  const sql = scan.files.filter((f) => f.rel.endsWith('.sql'));
  if (sql.length && has('supabase')) {
    const created = new Map<string, { file: string; line: number }>();
    const secured = new Set<string>();
    const dropped = new Set<string>();
    const clean = (n: string) => n.replace(/"/g, '').replace(/^public\./i, '').toLowerCase();
    for (const f of sql) {
      const text = f.text.replace(/--[^\n]*/g, (c) => ' '.repeat(c.length));
      for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)/gi)) {
        const raw = m[1].replace(/"/g, '');
        if (raw.includes('.') && !/^public\./i.test(raw)) continue; // other schemas are not exposed by the API
        if (!created.has(clean(m[1]))) created.set(clean(m[1]), { file: f.rel, line: lineOf(text, m.index!) });
      }
      for (const m of text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)\s+enable\s+row\s+level\s+security/gi)) secured.add(clean(m[1]));
      // RLS switched on in a loop over table names: the names are not readable, so trust the file.
      if (/execute\s+format\s*\([^)]*enable\s+row\s+level\s+security/i.test(text)) {
        for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)/gi)) secured.add(clean(m[1]));
      }
      for (const m of text.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)/gi)) dropped.add(clean(m[1]));
      for (const m of text.matchAll(/create\s+policy[^;]*?\bfor\s+(all|insert|update|delete)\b[^;]*?(?:using|with\s+check)\s*\(\s*true\s*\)[^;]*;/gi)) {
        if (/\bto\s+service_role\b/i.test(m[0])) continue;
        out.push({
          rule: 'open-write-policy', area: 'data', severity: /\bto\s+authenticated\b/i.test(m[0]) ? 'medium' : 'high',
          title: 'Database rule lets anyone change rows', file: f.rel, line: lineOf(text, m.index!),
          detail: `A ${m[1].toLowerCase()} policy is written with "true" as its condition, so it allows the change for every caller it applies to${/\bto\s+authenticated\b/i.test(m[0]) ? ' (any signed-in user)' : ''}, whoever owns the row.`,
          fix: 'Replace "true" with a condition that ties the row to the caller, for example auth.uid() = user_id.',
        });
      }
    }
    const open = [...created.entries()].filter(([t]) => !secured.has(t) && !dropped.has(t));
    if (open.length) out.push({
      rule: 'table-without-rls', area: 'data', severity: 'high',
      title: open.length === 1 ? `Table "${open[0][0]}" has no row level security` : `${open.length} tables have no row level security`,
      file: open[0][1].file, line: open[0][1].line,
      detail: `No "enable row level security" statement was found for: ${open.slice(0, 12).map(([t]) => t).join(', ')}${open.length > 12 ? ` and ${open.length - 12} more` : ''}. Without it, anyone holding the public key that ships in your app can read and change every row through the Supabase API. This check reads only the SQL files in the project; tables secured in the dashboard are not visible to it.`,
      fix: 'Run "alter table <name> enable row level security" for each table and add policies for who may read and write.',
    });
  }

  // 4. Firebase security rules left open.
  for (const f of scan.files) {
    if (/(^|\/)(firestore|storage)\.rules$/.test(f.rel)) {
      const m = /allow\s+[\w,\s]*\bwrite\b[\w,\s]*:\s*if\s+true\s*;/.exec(f.text) ?? /allow\s+read\s*,\s*write\s*;/.exec(f.text);
      if (m && !inComment(f.text, m.index)) out.push({
        rule: 'open-firebase-rules', area: 'data', severity: 'critical', title: 'Firebase rules allow anyone to write', file: f.rel, line: lineOf(f.text, m.index),
        detail: 'A rule grants write access with no condition, so anyone on the internet can change or delete this data.',
        fix: 'Require request.auth != null and check that the document belongs to the caller.',
      });
    }
    if (/(^|\/)database\.rules\.json$/.test(f.rel)) {
      const m = /"\.write"\s*:\s*(true|"true")/.exec(f.text);
      if (m) out.push({
        rule: 'open-firebase-rules', area: 'data', severity: 'critical', title: 'Realtime Database rules allow anyone to write', file: f.rel, line: lineOf(f.text, m.index),
        detail: '".write" is set to true, so anyone on the internet can change or delete this data.',
        fix: 'Set ".write" to a condition such as "auth != null" and scope it to the user\'s own path.',
      });
    }
  }

  // 5. Code patterns.
  const localhost: { file: string; line: number }[] = [];
  const rawHtml: { file: string; line: number }[] = [];
  for (const f of code) {
    if (TEST_PATH.test(f.rel)) continue;
    let m = /(?:JWT_SECRET|SESSION_SECRET|AUTH_SECRET|NEXTAUTH_SECRET|ENCRYPTION_KEY|\b\w*_SECRET)\s*(?:\|\||\?\?)\s*['"`][^'"`]{3,}['"`]/.exec(f.text);
    if (m && !inComment(f.text, m.index)) out.push({
      rule: 'fallback-secret', area: 'security', severity: 'high', title: 'A default secret is built into the code', file: f.rel, line: lineOf(f.text, m.index),
      detail: 'When the environment variable is missing, the code falls back to a fixed secret that anyone reading the code knows. Tokens signed with it can be forged.',
      fix: 'Remove the fallback and stop the app at start-up when the secret is missing.',
    });
    m = /\.(?:query|execute|raw|unsafe|queryRawUnsafe|executeRawUnsafe)\s*\(\s*`[^`]*\b(?:select|insert|update|delete)\b[^`]*\$\{/i.exec(f.text);
    if (m && !inComment(f.text, m.index)) out.push({
      rule: 'sql-built-from-text', area: 'security', severity: 'high', title: 'Database query built by joining text', file: f.rel, line: lineOf(f.text, m.index),
      detail: 'A value is placed straight into the SQL text. If any part of it comes from a user, they can rewrite the query and read or delete other data.',
      fix: 'Pass values as query parameters ($1, ?) instead of putting them in the string.',
    });
    if (/Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]/.test(f.text) && /Access-Control-Allow-Credentials['"]?\s*[:,]\s*['"]?true/.test(f.text)) {
      const i = f.text.search(/Access-Control-Allow-Credentials/);
      out.push({
        rule: 'open-cors-with-credentials', area: 'security', severity: 'high', title: 'Any website may call this with the user\'s login', file: f.rel, line: lineOf(f.text, i),
        detail: 'The response allows every origin and also allows credentials. Browsers refuse that exact pair, and the usual workaround (echoing the caller\'s origin) lets any site act as the signed-in user.',
        fix: 'List the origins you trust and return only those.',
      });
    }
    m = /dangerouslySetInnerHTML|\bv-html=|\{@html\s/.exec(f.text);
    if (m && !/sanitize|DOMPurify|xss\(/i.test(f.text)) rawHtml.push({ file: f.rel, line: lineOf(f.text, m.index) });
    m = /['"`]https?:\/\/(?:localhost|127\.0\.0\.1):\d+/.exec(f.text);
    if (m && !inComment(f.text, m.index) && !/\.config\.[jt]s$|(^|\/)scripts?\//.test(f.rel)) {
      const lineStart = f.text.lastIndexOf('\n', m.index) + 1;
      if (!/\|\||\?\?|process\.env|import\.meta\.env|__DEV__|NODE_ENV/.test(f.text.slice(lineStart, m.index))) localhost.push({ file: f.rel, line: lineOf(f.text, m.index) });
    }
    if (/(^|\/)(app\/api|pages\/api)\/(test|debug|seed|tmp|example|hello)(\/|\.)/.test(f.rel)) out.push({
      rule: 'leftover-route', area: 'upkeep', severity: 'medium', title: 'Test or debug route is part of the app', file: f.rel, line: 1,
      detail: 'This route looks like scaffolding. Once deployed it is reachable by anyone who guesses the address.',
      fix: 'Delete it, or protect it and confirm it is needed.',
    });
  }
  if (rawHtml.length) out.push({
    rule: 'raw-html', area: 'security', severity: 'low', title: `Raw HTML is inserted into the page in ${rawHtml.length} ${rawHtml.length === 1 ? 'place' : 'places'}`,
    file: rawHtml[0].file, line: rawHtml[0].line, routes: rawHtml.map((x) => x.file),
    detail: 'No sanitiser was found in these files. If the HTML can contain anything a user typed, it can run script in other users\' browsers.',
    fix: 'Pass the HTML through a sanitiser such as DOMPurify, or render it as text.',
  });
  if (localhost.length) out.push({
    rule: 'hardcoded-localhost', area: 'upkeep', severity: 'low', title: `A local address is fixed in the code in ${localhost.length} ${localhost.length === 1 ? 'place' : 'places'}`,
    file: localhost[0].file, line: localhost[0].line, routes: localhost.map((x) => x.file),
    detail: 'These calls point at your own computer with no environment setting, so they will fail once the app is deployed.',
    fix: 'Read the address from an environment variable.',
  });

  // 6. Upkeep.
  if (code.length >= 15 && !code.some((f) => /\.(test|spec)\.[jt]sx?$|(^|\/)(__tests__|tests?|e2e)\//.test(f.rel))) out.push({
    rule: 'no-tests', area: 'upkeep', severity: 'low', title: 'No automated tests were found', file: 'package.json', line: 1,
    detail: `${code.length} source files and no test files. Every change, including ones made by an AI assistant, can break something that nobody notices until a user does.`,
    fix: 'Start with a few tests on the paths that touch money and sign-in.',
  });
  if (det.deps.size && !['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].some((n) => existsSync(join(scan.root, n)))) out.push({
    rule: 'no-lockfile', area: 'upkeep', severity: 'low', title: 'No dependency lock file at the project root', file: 'package.json', line: 1,
    detail: 'Without a lock file every install can pull different package versions, so the app you tested may not be the app you deploy.',
    fix: 'Commit the lock file your package manager creates.',
  });
  return out;
}
