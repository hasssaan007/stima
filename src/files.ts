import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SourceFile } from './types.js';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.expo', '.turbo', '.vercel', '.netlify',
  'out', 'coverage', '.cache', 'vendor', 'Pods', 'android', 'ios', '.output', '.svelte-kit',
  '.nuxt', '__pycache__', '.venv', 'venv', 'target', '.wrangler', '.temp', '.idea', '.vscode',
]);
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|astro|sql)$/;
const CONFIG_NAMES = new Set([
  'package.json', 'vercel.json', 'netlify.toml', 'wrangler.toml', 'wrangler.json', 'wrangler.jsonc',
  'firebase.json', 'firestore.rules', 'storage.rules', 'database.rules.json', 'config.toml', 'app.json', 'eas.json', 'tsconfig.json', 'jsconfig.json',
]);
const MAX_BYTES = 512 * 1024;
const MAX_FILES = 20000;

export interface Scan {
  root: string;
  files: SourceFile[];
  /** Environment variable NAMES by file. Values are never read into memory beyond the parse. */
  envNames: { file: string; name: string; line: number }[];
  byRel: Map<string, SourceFile>;
  /** Languages seen but not read (by file extension). */
  unread: Set<string>;
}

export function scan(root: string): Scan {
  const files: SourceFile[] = [];
  const envNames: Scan['envNames'] = [];
  const unread = new Set<string>();
  const seenOther = new Map<string, number>();
  const OTHER: Record<string, string> = { py: 'Python', go: 'Go', rb: 'Ruby', php: 'PHP', java: 'Java', kt: 'Kotlin', cs: 'C#', rs: 'Rust', dart: 'Dart', swift: 'Swift' };
  const walk = (dir: string, rel: string): void => {
    if (files.length >= MAX_FILES) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(abs, r);
        continue;
      }
      if (!e.isFile()) continue;
      const other = OTHER[e.name.slice(e.name.lastIndexOf('.') + 1)];
      if (other) { seenOther.set(other, (seenOther.get(other) ?? 0) + 1); if (seenOther.get(other)! >= 3) unread.add(other); continue; }
      const isEnv = /^\.env(\..+)?$/.test(e.name);
      const isCode = CODE_EXT.test(e.name) && !/\.min\.js$|\.d\.ts$/.test(e.name);
      if (!isEnv && !isCode && !CONFIG_NAMES.has(e.name)) continue;
      try { if (statSync(abs).size > MAX_BYTES) continue; } catch { continue; }
      let text: string;
      try { text = readFileSync(abs, 'utf8'); } catch { continue; }
      if (isEnv) {
        // Keep only the variable names. Secret values never leave this function.
        text.split(/\r?\n/).forEach((l, i) => {
          const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l);
          if (m) envNames.push({ file: r, name: m[1], line: i + 1 });
        });
        continue;
      }
      files.push({ rel: r, abs, text });
    }
  };
  walk(root, '');
  return { root, files, envNames, unread, byRel: new Map(files.map((f) => [f.rel, f])) };
}

export function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/** True when the match at `index` sits on a line that is only a comment. */
export function inComment(text: string, index: number): boolean {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  const head = text.slice(start, index).trimStart();
  return head.startsWith('//') || head.startsWith('*') || head.startsWith('/*') || head.startsWith('#');
}

export function stripJsonComments(s: string): string {
  return s.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str ?? '')
    .replace(/,(\s*[}\]])/g, '$1');
}
