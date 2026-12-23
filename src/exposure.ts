import type { Scan } from './files.js';
import { inComment, lineOf } from './files.js';
import type { Detection } from './detect.js';
import type { Finding, Service, Severity, SourceFile } from './types.js';

type Kind = 'ai' | 'email' | 'sms';
interface Paid { kind: Kind; re: RegExp; needs?: RegExp; svc?: string; what: string }

const PAID: Paid[] = [
  { kind: 'ai', re: /\.chat\.completions\.create\s*\(/g, what: 'chat completion' },
  { kind: 'ai', re: /\.responses\.create\s*\(/g, what: 'model response' },
  { kind: 'ai', re: /\.messages\.(create|stream)\s*\(/g, needs: /anthropic/i, svc: 'anthropic', what: 'Claude message' },
  { kind: 'ai', re: /\b(generateText|streamText|generateObject|streamObject)\s*\(/g, needs: /from\s+['"]ai['"]/, what: 'AI SDK generation' },
  { kind: 'ai', re: /\.generateContent(Stream)?\s*\(/g, svc: 'gemini', what: 'Gemini generation' },
  { kind: 'ai', re: /\.images\.generate\s*\(/g, svc: 'openai', what: 'image generation' },
  { kind: 'ai', re: /\.audio\.(transcriptions|speech)\.create\s*\(/g, svc: 'openai', what: 'audio call' },
  { kind: 'ai', re: /\.embeddings\.create\s*\(/g, what: 'embedding call' },
  { kind: 'ai', re: /replicate\.run\s*\(/g, svc: 'replicate', what: 'Replicate run' },
  { kind: 'ai', re: /https:\/\/api\.openai\.com/g, svc: 'openai', what: 'OpenAI request' },
  { kind: 'ai', re: /https:\/\/api\.anthropic\.com/g, svc: 'anthropic', what: 'Anthropic request' },
  { kind: 'ai', re: /https:\/\/generativelanguage\.googleapis\.com/g, svc: 'gemini', what: 'Gemini request' },
  { kind: 'ai', re: /https:\/\/api\.groq\.com/g, svc: 'groq', what: 'Groq request' },
  { kind: 'ai', re: /https:\/\/openrouter\.ai\/api/g, svc: 'openrouter', what: 'OpenRouter request' },
  { kind: 'ai', re: /https:\/\/api\.elevenlabs\.io/g, svc: 'elevenlabs', what: 'ElevenLabs request' },
  { kind: 'ai', re: /https:\/\/api\.replicate\.com/g, svc: 'replicate', what: 'Replicate request' },
  { kind: 'email', re: /\.emails\.send\s*\(/g, svc: 'resend', what: 'email send' },
  { kind: 'email', re: /sgMail\.send(Multiple)?\s*\(/g, svc: 'sendgrid', what: 'email send' },
  { kind: 'email', re: /https:\/\/api\.(resend|sendgrid)\.com/g, what: 'email send' },
  { kind: 'email', re: /\.sendEmail(WithTemplate)?\s*\(/g, needs: /postmark/i, svc: 'postmark', what: 'email send' },
  { kind: 'sms', re: /\.messages\.create\s*\(/g, needs: /twilio/i, svc: 'twilio', what: 'SMS send' },
  { kind: 'sms', re: /\.verifications\.create\s*\(/g, svc: 'twilio', what: 'SMS verification' },
  { kind: 'sms', re: /https:\/\/(api|verify)\.twilio\.com/g, svc: 'twilio', what: 'SMS send' },
];
/** URL paths on a provider host that cost nothing (sign-in, key exchange, model lists). */
const FREE_PATH = /^[^'"`\s]*\/(auth|oauth|keys?|models|credits)\b(?![^'"`\s]*:generate)/;

/** A person is identified. */
const USER_AUTH = /\.auth\.getUser\s*\(|\.auth\.getClaims\s*\(|\.auth\.getSession\s*\(|getServerSession\s*\(|\bauth\s*\(\s*\)|currentUser\s*\(|verifyIdToken\s*\(|jwt\.verify\s*\(|jwtVerify\s*\(|\bgetToken\s*\(|verifyToken\s*\(|require(Auth|User|Session|Admin)\b|with(Auth|Session)\b|getAuth\s*\(|auth\.protect\s*\(|getKindeServerSession|validateRequest\s*\(|validateSession\s*\(|isAuthenticated|ctx\.(user|session)\b|context\.auth\b|request\.auth\b/i;
/** Another machine is identified (scheduled job, webhook, API key). */
const MACHINE_AUTH = /CRON_SECRET|timingSafeEqual|constructEvent(Async)?\s*\(|webhooks?\.verify|verifyWebhook|verifySignature|createHmac|x-api-key|x-cron|x-webhook|headers\.get\(\s*['"][^'"]*(secret|signature|verification|api-?key|token)[^'"]*['"]\s*\)|(?:env\.get\(\s*['"]|process\.env\.)\w*(CRON|PUSH|WEBHOOK|HOOK|INTERNAL|ADMIN|WORKER|SHARED|SIGNING)\w*_(SECRET|TOKEN|KEY)\b/i;
const AUTH_WEAK = /headers\.get\(\s*['"]authorization['"]\s*\)|headers\.authorization|headers\[['"]authorization['"]\]/i;
const RATE = /\b\w*(rate_?limit|throttle|quota|checkLimit|usageLimit|dailyLimit|limitReached|tooMany)\w*\s*\(|rate_?limit\w*\.\w+\s*\(|limiter\.\w+\s*\(|turnstile|recaptcha|hcaptcha|siteverify|deductCredits?|consumeCredits?|spendCredits?|remaining(Credits|Tokens|Requests)|credits?\s*(<=?|>=?|-=)|status\s*:\s*429|\b429\b\s*\)/i;
const PUBLIC_PREFIX = /^(NEXT_PUBLIC_|EXPO_PUBLIC_|VITE_|REACT_APP_|NUXT_PUBLIC_|GATSBY_|PUBLIC_)/;
const SECRET_NAME = /OPENAI|ANTHROPIC|CLAUDE_API|GEMINI|GOOGLE_GENERATIVE|GROQ|OPENROUTER|ELEVEN|REPLICATE|RESEND|SENDGRID|POSTMARK|TWILIO_AUTH|SERVICE_ROLE|STRIPE_SECRET|_SECRET(_|$)|PRIVATE_KEY/;
const IMPORT = /(?:import|export)\s+([^'";]*?)\s*from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
const EXTS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];
const DECL = /\n(?:export\s|async\s+function\s|function\s|const\s|let\s|var\s|class\s|type\s|interface\s)/;
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'await', 'typeof', 'new', 'async']);

/** Requests per second used for the worst-case figure: one small script, not a botnet. */
export const DRAIN_RPS = 10;

function entryKind(f: SourceFile): string | null {
  const r = f.rel;
  if (/(^|\/)supabase\/functions\/[^/_][^/]*\/index\.(ts|js)$/.test(r)) return 'Supabase edge function';
  if (/(^|\/)app\/(.*\/)?route\.(ts|js|mjs|tsx)$/.test(r) || /(^|\/)pages\/api\/.+\.(ts|js|tsx)$/.test(r)) return 'API route';
  if (/(^|\/)netlify\/(edge-)?functions\/.+\.(ts|js|mjs)$/.test(r)) return 'Netlify function';
  if (/(^|\/)server\/api\/.+\.(ts|js)$/.test(r) || /\+server\.(ts|js)$/.test(r)) return 'API route';
  if (/^\s*['"]use server['"]/.test(f.text)) return 'server action';
  if (/(^|\/)api\/[^/]+\.(ts|js)$/.test(r) && /export\s+default/.test(f.text)) return 'API route';
  if (/export\s+default\s*\{[\s\S]{0,400}?\bfetch\s*[(:]/.test(f.text) || /Deno\.serve\s*\(|addEventListener\(\s*['"]fetch['"]/.test(f.text)) return 'Worker';
  if (/\b(app|router|server|api)\.(get|post|put|patch|delete|all)\(\s*['"`]\//.test(f.text) && /express|hono|fastify|koa|elysia|itty-router/.test(f.text)) return 'server route';
  if (/onRequest\s*\(|onCall\s*\(|functions\.https\./.test(f.text) && /firebase-functions/.test(f.text)) return 'Cloud Function';
  return null;
}

/** A stretch of code that an entry point can actually run. */
interface Segment { file: SourceFile; text: string; start: number }
interface Hit { file: SourceFile; index: number; paid: Paid }

function paidHits(seg: Segment): Hit[] {
  const hits: Hit[] = [];
  for (const p of PAID) {
    if (p.needs && !p.needs.test(seg.file.text)) continue;
    p.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.re.exec(seg.text))) {
      if (inComment(seg.text, m.index)) continue;
      if (m[0].startsWith('https://') && FREE_PATH.test(seg.text.slice(m.index + m[0].length, m.index + m[0].length + 80))) continue;
      hits.push({ file: seg.file, index: seg.start + m.index, paid: p });
      break;
    }
  }
  return hits;
}

const an = (s: string) => (/^[aeiou]/i.test(s) || /^(SMS|AI)\b/.test(s) ? 'an' : 'a') + ' ' + s;

export function findExposure(scan: Scan, det: Detection, catalog: Service[]): Finding[] {
  const findings: Finding[] = [];
  const code = scan.files.filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|astro)$/.test(f.rel));
  const pkgRoots = scan.files.filter((f) => /(^|\/)package\.json$/.test(f.rel))
    .map((f) => f.rel.replace(/\/?package\.json$/, '')).sort((a, b) => b.length - a.length);
  const rootOf = (rel: string) => pkgRoots.find((r) => r === '' || rel.startsWith(r + '/')) ?? '';

  const norm = (p: string) => {
    const out: string[] = [];
    for (const seg of p.split('/')) { if (seg === '..') out.pop(); else if (seg && seg !== '.') out.push(seg); }
    return out.join('/');
  };
  const lookup = (base: string): SourceFile | undefined => {
    const b = base.replace(/\.(js|mjs)$/, '');
    for (const cand of [base, b]) for (const e of EXTS) { const f = scan.byRel.get(cand + e); if (f) return f; }
    return undefined;
  };
  const resolve = (from: SourceFile, spec: string): SourceFile | undefined => {
    if (spec.startsWith('.')) return lookup(norm(from.rel.replace(/[^/]*$/, '') + spec));
    const m = /^[@~]\/(.+)$/.exec(spec);
    if (!m) return undefined;
    const root = rootOf(from.rel);
    const pre = root ? root + '/' : '';
    return lookup(norm(`${pre}src/${m[1]}`)) ?? lookup(norm(`${pre}${m[1]}`)) ?? lookup(norm(`${pre}app/${m[1]}`));
  };
  const importCache = new Map<SourceFile, { names: string[]; target: SourceFile }[]>();
  const importsOf = (f: SourceFile) => {
    let out = importCache.get(f);
    if (out) return out;
    out = [];
    IMPORT.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = IMPORT.exec(f.text))) {
      const spec = m[2] ?? m[3] ?? m[4] ?? m[5];
      const target = spec && resolve(f, spec);
      if (!target) continue;
      const names = (m[1] ?? '').replace(/\btype\s+/g, '').split(/[{},]/)
        .map((x) => x.trim().split(/\s+as\s+/).pop()!.replace(/^\*\s*/, '').trim()).filter((x) => /^[A-Za-z_$][\w$]*$/.test(x));
      out.push({ names, target });
    }
    importCache.set(f, out);
    return out;
  };
  /** One top-level function or constant, up to the next top-level declaration. */
  const bodyOf = (f: SourceFile, name: string): Segment | null => {
    const safe = name.replace(/\$/g, '\\$');
    const m = new RegExp(`(?:function\\s+${safe}\\s*[(<]|(?:const|let|var)\\s+${safe}\\s*[=:])`).exec(f.text);
    if (!m) return null;
    const start = m.index;
    const rest = f.text.slice(start + m[0].length);
    const end = rest.search(DECL);
    return { file: f, start, text: f.text.slice(start, start + m[0].length + (end < 0 ? Math.min(rest.length, 12000) : end)) };
  };
  /**
   * The code an entry point can run: its own file, then the body of each imported function it
   * calls, followed three levels deep. Following calls instead of whole files keeps a route from
   * being blamed for a paid call, or credited with an auth check, in a function it never uses.
   */
  const reach = (entry: SourceFile): Segment[] => {
    const segs: Segment[] = [{ file: entry, text: entry.text, start: 0 }];
    const seen = new Set<string>([entry.rel + ':0']);
    let frontier = segs.slice();
    const push = (s: Segment, next: Segment[]) => {
      const k = `${s.file.rel}:${s.start}`;
      if (seen.has(k) || segs.length >= 120) return;
      seen.add(k); segs.push(s); next.push(s);
    };
    for (let depth = 0; depth < 3 && frontier.length; depth++) {
      const next: Segment[] = [];
      for (const seg of frontier) {
        const used = (n: string) => new RegExp(`(?<![\\w$.])${n.replace(/\$/g, '\\$')}\\b(?!\\s*[,}]\\s*from)`).test(seg.text.replace(/^\s*import[^;]*;?/gm, ''));
        for (const imp of importsOf(seg.file)) {
          if (!imp.names.length) { push({ file: imp.target, text: imp.target.text, start: 0 }, next); continue; }
          for (const name of imp.names) {
            if (!used(name)) continue;
            push(bodyOf(imp.target, name) ?? { file: imp.target, text: imp.target.text, start: 0 }, next);
          }
        }
        if (seg.start === 0 && seg.text.length === seg.file.text.length) continue;
        const calls = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g; // helpers in the same file
        let m: RegExpExecArray | null;
        while ((m = calls.exec(seg.text))) {
          if (KEYWORDS.has(m[1])) continue;
          const b = bodyOf(seg.file, m[1]);
          if (b && b.start !== seg.start) push(b, next);
        }
      }
      frontier = next;
    }
    return segs;
  };

  const aiServices = det.services.map((d) => catalog.find((s) => s.id === d.id)).filter((s): s is Service => !!s?.models);
  const call = (inUsd: number, outUsd: number, model: string, text: string) => {
    const cap = /max_(?:completion_|output_)?tokens\s*:\s*(\d{2,6})|max(?:Output)?Tokens\s*:\s*(\d{2,6})/.exec(text);
    const out = cap ? Number(cap[1] ?? cap[2]) : 800;
    return { usd: (1500 * inUsd + out * outUsd) / 1e6, model, out };
  };
  const priceOf = (text: string, svcHint?: string) => {
    const pool = catalog.filter((s) => s.models);
    for (const s of pool) {
      for (const m of [...s.models!].sort((a, b) => b.id.length - a.id.length)) {
        if (text.includes(`'${m.id}'`) || text.includes(`"${m.id}"`) || text.includes('`' + m.id + '`')) return call(m.inUsd, m.outUsd, m.id, text);
      }
    }
    const svc = pool.find((s) => s.id === svcHint) ?? aiServices[0];
    const m = svc?.models?.find((x) => x.id === svc.defaultModel);
    return m ? call(m.inUsd, m.outUsd, `${m.id} (assumed)`, text) : null;
  };
  const unitPrice = (id: string, metric: string): number | null => {
    for (const p of catalog.find((s) => s.id === id)?.plans ?? []) { const r = p.overage[metric]; if (typeof r === 'number') return r; }
    return null;
  };

  const noJwt = new Set<string>();
  for (const f of scan.files) {
    if (!/(^|\/)supabase\/config\.toml$/.test(f.rel)) continue;
    const re = /\[functions\.([^\]\s]+)\]([^[]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(f.text))) if (/verify_jwt\s*=\s*false/.test(m[2])) noJwt.add(m[1].replace(/['"]/g, ''));
  }
  const middlewareAuth = code.filter((f) => {
    const root = rootOf(f.rel);
    const local = root ? f.rel.slice(root.length + 1) : f.rel;
    return /^(src\/)?middleware\.(ts|js)$/.test(local) && (USER_AUTH.test(f.text) || /clerkMiddleware|updateSession|withAuth/.test(f.text));
  });

  const entries = new Set<SourceFile>();
  for (const f of code) {
    const kind = entryKind(f);
    if (!kind) continue;
    entries.add(f);
    const segs = reach(f);
    const hits = segs.flatMap(paidHits);
    {
      const code0 = segs.map((x) => x.text).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
      const who = USER_AUTH.test(code0) || MACHINE_AUTH.test(code0);
      const person0 = USER_AUTH.test(code0);
      const isWebhook = /webhook/i.test(f.rel);
      if (isWebhook && !person0 && !MACHINE_AUTH.test(code0) && !/signature|hmac|svix|genuine|verif\w*\s*\(/i.test(code0)) {
        const pay = /stripe|paddle|lemon|razorpay|paypal|revenuecat/i.test(code0);
        findings.push({
          rule: 'unsigned-webhook', area: 'payments', severity: pay ? 'critical' : 'high',
          title: pay ? 'Payment webhook accepts unsigned events' : 'Webhook accepts unsigned events', file: f.rel, line: 1,
          detail: `No signature or shared-secret check was found in this ${kind}. Anyone who knows the address can post a made-up event${pay ? ', for example a payment that never happened, and unlock paid features for free' : ''}.`,
          fix: pay ? 'Verify the provider signature on the raw request body (for Stripe, stripe.webhooks.constructEvent) and reject anything that fails.' : 'Verify the sender signature or a shared secret before acting on the event.',
        });
      }
      // Public by nature: sign-in flows, link callbacks, feeds. Flagging them would be noise.
      const publicByDesign = /(^|\/|-)(login|logout|signin|signup|sign-in|sign-up|register|auth|oauth|callback|confirm|verify|reset|otp|magic|feed|rss|sitemap|public|track|unsubscribe|health|status)(\/|-|\.|$)/i.test(f.rel);
      const admin = /SERVICE_ROLE|createAdminClient|supabaseAdmin|adminClient|admin\.firestore\s*\(|firebase-admin/.test(code0);
      const write = /\.(insert|update|upsert|delete)\s*\(/.exec(f.text);
      if (admin && write && !who && !isWebhook && !publicByDesign && !AUTH_WEAK.test(f.text) && !/\[(token|code|key|secret|invite|hash|slug)\]/i.test(f.rel)) {
        findings.push({
          rule: 'admin-write-without-login', area: 'data', severity: 'medium',
          title: 'Public route writes to the database with full admin rights', file: f.rel, line: lineOf(f.text, write.index),
          detail: 'These routes use an admin database client, which skips every row rule, and write data. No login or shared-secret check was found on the way there. That can be intended for a public form, but then every value must be validated, because nothing else stands between a stranger and the table.',
          fix: 'For each route, either check the caller first or validate every field strictly and add a rate limit.',
          site: 'admin-write',
        });
      }
    }
    if (!hits.length) continue;
    const raw = segs.map((s) => s.text).join('\n');
    // Guards are looked for in code only: a comment that mentions a rate limit is not a rate limit.
    const all = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
    const person = USER_AUTH.test(all);
    const machine = !person && MACHINE_AUTH.test(all);
    const weak = !person && !machine && AUTH_WEAK.test(f.text);
    const limited = RATE.test(all);
    const fnName = /supabase\/functions\/([^/]+)\//.exec(f.rel)?.[1];
    const mw = middlewareAuth.find((m) => rootOf(m.rel) === rootOf(f.rel));
    const linkToken = /\[(token|code|key|secret|invite|hash)\]/i.test(f.rel);
    if (process.env.BILLSHOCK_DEBUG) process.stderr.write(`${f.rel}  segs=${segs.length} hits=${hits.map((h) => h.paid.kind).join(',')} person=${person} machine=${machine} weak=${weak} limited=${limited}\n`);

    for (const kindId of ['ai', 'sms', 'email'] as Kind[]) {
      const hit = hits.find((h) => h.paid.kind === kindId);
      if (!hit || machine) continue;
      const label = { ai: 'AI', sms: 'SMS', email: 'email' }[kindId];
      const site = `${hit.file.rel}:${lineOf(hit.file.text, hit.index)}`;
      const where = hit.file === f ? '' : ` (the call is at ${site})`;
      let drain: number | undefined;
      let basis = '';
      if (kindId === 'ai') {
        const p = priceOf(all, hit.paid.svc);
        if (p) { drain = p.usd * DRAIN_RPS * 3600; basis = ` Priced on ${p.model} with 1,500 tokens in and ${p.out.toLocaleString('en-US')} out per call.`; }
      }
      if (kindId === 'sms') { const u = unitPrice('twilio', 'sms'); if (u) drain = u * DRAIN_RPS * 3600; }
      if (kindId === 'email') { const u = unitPrice(hit.paid.svc ?? 'resend', 'emails') ?? unitPrice('resend', 'emails'); if (u) drain = u * DRAIN_RPS * 3600; }

      let severity: Severity | null = null;
      let title = '';
      let detail = '';
      let fix = '';
      if (!person && !weak && !limited) {
        severity = linkToken ? 'medium' : kindId === 'email' ? 'high' : 'critical';
        title = `Paid ${label} call reachable without login`;
        detail = `This ${kind} makes ${an(hit.paid.what)}${where}. No login check and no limit were found on the way there.` +
          (fnName && !noJwt.has(fnName) ? ' Supabase asks for a token by default, but the public anon key that ships inside your app passes that check.' : '') +
          (fnName && noJwt.has(fnName) ? ' verify_jwt is set to false for this function in supabase/config.toml.' : '');
        fix = kindId === 'email'
          ? 'If this has to be public (sign-up, contact form), add a rate limit per address and per IP, or a captcha. Otherwise check the signed-in user first.'
          : `Check the signed-in user at the top of this ${kind} and return 401 when there is none, then add a per-user limit.`;
      } else if (!person && !weak && limited && kindId !== 'email') {
        severity = 'medium';
        title = `Paid ${label} call is public, held back only by a limit`;
        detail = `This ${kind} makes ${an(hit.paid.what)}${where} with no login. A limit or captcha was found, so the cost is bounded by how tight that limit is.`;
        fix = 'Confirm the limit is counted per IP or per device and is low enough that the worst case is a bill you can accept.';
      } else if (weak) {
        severity = 'high';
        title = `Paid ${label} call reads a token but never verifies it`;
        detail = `This ${kind} reads the Authorization header and makes ${an(hit.paid.what)}${where}, but no call that verifies the token was found.`;
        fix = 'Verify the token (for example supabase.auth.getUser or your auth library) and reject the request when it fails.';
      } else if (person && !limited && kindId !== 'email') {
        severity = 'medium';
        title = `Paid ${label} call has no usage limit`;
        detail = `This ${kind} checks the user and makes ${an(hit.paid.what)}${where}, but no rate limit or quota was found. Anyone who signs up can call it in a loop.`;
        fix = 'Add a per-user rate limit or a daily quota before the paid call.';
      }
      if (!severity) continue;
      findings.push({
        rule: 'open-paid-endpoint', severity, title, file: f.rel, line: hit.file === f ? lineOf(f.text, hit.index) : 1, detail: detail + basis, fix,
        drainPerHourUsd: drain, site,
        caveat: linkToken && !person ? 'This route is reached through a private link token, which limits who can call it. Check the token is verified before the paid call and that each token has a use limit.'
          : mw && !person ? `${mw.rel} has an auth check that may cover this route. Confirm its matcher includes it.` : undefined,
      });
    }

    const aiHit = hits.find((h) => h.paid.kind === 'ai');
    if (aiHit) {
      const m = /model\s*:\s*(?:\w+\.)*(?:body|json|payload|params|query|input|data|req)\.\w+/.exec(f.text);
      if (m) findings.push({
        rule: 'caller-picks-model', severity: 'medium', title: 'The caller chooses which AI model runs', file: f.rel, line: lineOf(f.text, m.index),
        detail: 'The model name comes from the request, so a caller can switch to the most expensive model your key can reach.',
        fix: 'Pick the model on the server, or accept only names from a fixed list.',
      });
      if (!/max_(completion_|output_)?tokens|max(Output)?Tokens/.test(all)) {
        findings.push({
          rule: 'no-output-cap', severity: 'low', title: 'AI call has no output limit', file: aiHit.file.rel, line: lineOf(aiHit.file.text, aiHit.index),
          detail: 'No maximum output length is set, so one request can produce the longest answer the model allows.',
          fix: 'Set a maximum output token count that fits the feature.',
        });
      }
    }
  }

  // Secret keys under a prefix that bundlers copy into the app everyone downloads.
  const seen = new Set<string>();
  const flagSecret = (name: string, file: string, line: number) => {
    if (seen.has(name) || !PUBLIC_PREFIX.test(name) || !SECRET_NAME.test(name.replace(PUBLIC_PREFIX, ''))) return;
    seen.add(name);
    findings.push({
      rule: 'secret-in-client', severity: 'critical', title: `Secret key shipped to every visitor: ${name}`, file, line,
      detail: `Variables starting with ${PUBLIC_PREFIX.exec(name)![1]} are copied into the app bundle, where anyone can read them and spend on your account.`,
      fix: 'Rotate this key now, rename it without the public prefix, and call the service from a server route instead.',
    });
  };
  for (const f of code) {
    const re = /(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(f.text))) flagSecret(m[1], f.rel, lineOf(f.text, m.index));
  }
  for (const e of scan.envNames) flagSecret(e.name, e.file, e.line);

  // Paid calls made straight from code that runs on the user's device.
  const clientPkg = new Map<string, boolean>();
  const isClientPkg = (root: string): boolean => {
    if (!clientPkg.has(root)) {
      const pkg = scan.byRel.get(root ? `${root}/package.json` : 'package.json')?.text ?? '';
      const has = (n: string) => new RegExp(`"${n}"\\s*:`).test(pkg);
      const server = ['next', 'express', 'hono', 'fastify', 'nuxt', '@sveltejs/kit', 'astro', '@remix-run/node', 'wrangler'].some(has);
      clientPkg.set(root, has('react-native') || has('expo') || (has('vite') && !server));
    }
    return clientPkg.get(root)!;
  };
  for (const f of code) {
    if (entries.has(f) || /(^|\/)(supabase\/functions|functions|netlify|server|api|scripts?|tools|test|tests|__tests__|e2e)\//.test(f.rel) || /\.(test|spec|config)\.[jt]sx?$/.test(f.rel)) continue;
    const client = /^\s*['"]use client['"]/.test(f.text) || /dangerouslyAllowBrowser\s*:\s*true/.test(f.text) || isClientPkg(rootOf(f.rel));
    if (!client) continue;
    const sr = /(?:process\.env|import\.meta\.env|Constants\.expoConfig\S*)\.\w*SERVICE_ROLE\w*/.exec(f.text);
    if (sr) findings.push({
      rule: 'service-role-in-client', area: 'data', severity: 'critical', title: 'Admin database key used in code that runs on the user\'s device', file: f.rel, line: lineOf(f.text, sr.index),
      detail: 'The service role key skips every row rule. Code on the device can only use it if the key ships with the app, where anyone can extract it and take the whole database.',
      fix: 'Use the public anon key on the device and move this work to a server route or edge function.',
    });
    const hit = paidHits({ file: f, text: f.text, start: 0 })[0];
    if (!hit) continue;
    findings.push({
      rule: 'paid-call-in-client', severity: 'critical', title: 'Paid service called straight from the app', file: f.rel, line: lineOf(f.text, hit.index),
      detail: `This file runs on the user's device and makes ${an(hit.paid.what)}. The key it uses has to travel with the app, so anyone can extract it and use it.`,
      fix: 'Move this call behind a server route or edge function that checks the user, and keep the key there.',
    });
  }

  // One paid call reached from many routes is one problem: report it once and list the routes.
  const grouped = new Map<string, Finding>();
  for (const x of findings) {
    const shared = x.site === 'admin-write' || (x.site && x.site !== `${x.file}:${x.line}`);
    const k = shared ? `${x.rule}|${x.title}|${x.site}` : `${x.rule}|${x.file}|${x.title}`;
    const prev = grouped.get(k);
    if (!prev) { grouped.set(k, { ...x, routes: [x.file] }); continue; }
    if (!prev.routes!.includes(x.file)) prev.routes!.push(x.file);
    if (prev.caveat !== x.caveat) prev.caveat = undefined;
  }
  return [...grouped.values()].sort((a, b) =>
    RANK[a.severity] - RANK[b.severity] || (b.drainPerHourUsd ?? 0) - (a.drainPerHourUsd ?? 0) || a.file.localeCompare(b.file));
}
