import type { Scan } from './files.js';
import { stripJsonComments } from './files.js';
import type { Detected, Features, Service } from './types.js';

interface Sig {
  id: string;
  /** Exact package names, or prefixes ending in "/". */
  deps?: string[];
  files?: RegExp;
  env?: RegExp;
  code?: RegExp;
}

const SIGS: Sig[] = [
  { id: 'vercel', deps: ['vercel', '@vercel/'], files: /(^|\/)vercel\.json$/ },
  { id: 'netlify', deps: ['@netlify/', 'netlify-cli'], files: /(^|\/)netlify\.toml$/ },
  { id: 'cloudflare', deps: ['wrangler', '@cloudflare/'], files: /(^|\/)wrangler\.(toml|jsonc?)$/ },
  { id: 'supabase', deps: ['@supabase/'], files: /(^|\/)supabase\/config\.toml$/, env: /SUPABASE/ },
  { id: 'firebase', deps: ['firebase', 'firebase-admin', 'firebase-functions', '@react-native-firebase/'], files: /(^|\/)firebase\.json$/ },
  { id: 'neon', deps: ['@neondatabase/serverless'] },
  { id: 'upstash-redis', deps: ['@upstash/redis', '@upstash/ratelimit'], env: /^UPSTASH_REDIS/ },
  { id: 'clerk', deps: ['@clerk/'], env: /^(NEXT_PUBLIC_|EXPO_PUBLIC_|VITE_)?CLERK_/ },
  { id: 'expo-eas', files: /(^|\/)eas\.json$/ },
  { id: 'openai', deps: ['openai', '@ai-sdk/openai', '@langchain/openai'], env: /OPENAI_API_KEY/, code: /api\.openai\.com/ },
  { id: 'anthropic', deps: ['@anthropic-ai/sdk', '@ai-sdk/anthropic', '@langchain/anthropic'], env: /ANTHROPIC_API_KEY/, code: /api\.anthropic\.com/ },
  { id: 'gemini', deps: ['@google/generative-ai', '@google/genai', '@ai-sdk/google', '@langchain/google-genai'], env: /GEMINI_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY/, code: /generativelanguage\.googleapis\.com/ },
  { id: 'groq', deps: ['groq-sdk', '@ai-sdk/groq'], env: /GROQ_API_KEY/, code: /api\.groq\.com/ },
  { id: 'openrouter', deps: ['@openrouter/'], env: /OPENROUTER_API_KEY/, code: /openrouter\.ai\/api/ },
  { id: 'elevenlabs', deps: ['elevenlabs', '@elevenlabs/'], env: /ELEVENLABS_API_KEY/, code: /api\.elevenlabs\.io/ },
  { id: 'replicate', deps: ['replicate'], env: /REPLICATE_API_TOKEN/, code: /api\.replicate\.com/ },
  { id: 'resend', deps: ['resend'], env: /RESEND_API_KEY/, code: /api\.resend\.com/ },
  { id: 'sendgrid', deps: ['@sendgrid/'], env: /SENDGRID_API_KEY/, code: /api\.sendgrid\.com/ },
  { id: 'postmark', deps: ['postmark'], env: /POSTMARK_/, code: /api\.postmarkapp\.com/ },
  { id: 'twilio', deps: ['twilio'], env: /^TWILIO_/, code: /api\.twilio\.com/ },
  { id: 'stripe', deps: ['stripe', '@stripe/'], env: /STRIPE_/ },
  { id: 'google-maps', deps: ['@googlemaps/', '@react-google-maps/api', '@vis.gl/react-google-maps', 'react-native-google-places-autocomplete'], env: /GOOGLE_MAPS/, code: /maps\.googleapis\.com/ },
  { id: 'mapbox', deps: ['mapbox-gl', '@rnmapbox/maps', 'react-map-gl', '@mapbox/'], env: /MAPBOX/, code: /api\.mapbox\.com/ },
  { id: 'pinecone', deps: ['@pinecone-database/pinecone'], env: /PINECONE_API_KEY/ },
  { id: 'algolia', deps: ['algoliasearch', 'react-instantsearch'], env: /ALGOLIA_/ },
];

export interface Detection {
  services: Detected[];
  features: Features;
  /** Model ids found in the code, by service id. */
  models: Record<string, string[]>;
  /** All dependency names across every package.json. */
  deps: Set<string>;
  unsupported: string[];
  /** Model names in the code that have no entry in the price file, by service id. */
  unpricedModels: Record<string, string[]>;
}

export function detect(scan: Scan, catalog: Service[]): Detection {
  const deps = new Set<string>();
  const depSource = new Map<string, string>();
  for (const f of scan.files) {
    if (!/(^|\/)package\.json$/.test(f.rel)) continue;
    try {
      const pkg = JSON.parse(stripJsonComments(f.text));
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) {
        for (const d of Object.keys(pkg[k] ?? {})) {
          deps.add(d);
          if (!depSource.has(d)) depSource.set(d, f.rel);
        }
      }
    } catch { /* unreadable package.json is skipped */ }
  }
  const code = scan.files.filter((f) => !/\.(json|toml)$/.test(f.rel));
  const found = new Map<string, Detected>();
  const add = (id: string, ev: string) => {
    const d = found.get(id) ?? { id, evidence: [] };
    if (d.evidence.length < 4 && !d.evidence.includes(ev)) d.evidence.push(ev);
    found.set(id, d);
  };

  for (const sig of SIGS) {
    for (const want of sig.deps ?? []) {
      for (const d of deps) {
        if (want.endsWith('/') ? d.startsWith(want) : d === want) add(sig.id, `dependency ${d} (${depSource.get(d)})`);
      }
    }
    if (sig.files) for (const f of scan.files) if (sig.files.test(f.rel)) add(sig.id, `file ${f.rel}`);
    if (sig.env) for (const e of scan.envNames) if (sig.env.test(e.name)) add(sig.id, `env name ${e.name} (${e.file})`);
    if (sig.code) {
      for (const f of code) {
        if (sig.code.test(f.text)) { add(sig.id, `call in ${f.rel}`); break; }
      }
    }
  }

  const any = (re: RegExp) => code.some((f) => re.test(f.text));
  const hasFile = (re: RegExp) => scan.files.some((f) => re.test(f.rel));
  const firebaseJson = scan.files.find((f) => /(^|\/)firebase\.json$/.test(f.rel))?.text ?? '';
  const wrangler = scan.files.filter((f) => /(^|\/)wrangler\.(toml|jsonc?)$/.test(f.rel)).map((f) => f.text).join('\n');

  const features: Features = {
    ssr: ['next', '@remix-run/node', 'nuxt', '@sveltejs/kit', 'astro'].some((d) => deps.has(d)),
    serverRoutes: hasFile(/(^|\/)(app\/.*\/route|pages\/api\/.+|netlify\/functions\/.+|server\/api\/.+|\+server)\.(ts|js|mjs|tsx)$/),
    supabaseAuth: any(/\.auth\.(signIn\w*|signUp|getUser|getSession|onAuthStateChange)\s*\(/),
    supabaseStorage: found.has('supabase') && any(/\.storage\s*\.\s*from\s*\(/),
    supabaseRealtime: found.has('supabase') && any(/\.channel\s*\(/),
    supabaseFunctions: hasFile(/(^|\/)supabase\/functions\/[^/]+\/index\.(ts|js)$/) || any(/\.functions\.invoke\s*\(/),
    firebaseAuth: any(/firebase\/auth|getAuth\s*\(|@react-native-firebase\/auth/),
    firestore: any(/firebase\/firestore|getFirestore\s*\(|@react-native-firebase\/firestore|admin\.firestore\s*\(/),
    firebaseStorage: any(/firebase\/storage|getStorage\s*\(|@react-native-firebase\/storage/),
    firebaseFunctions: deps.has('firebase-functions') || /"functions"\s*:/.test(firebaseJson),
    firebaseHosting: /"hosting"\s*:/.test(firebaseJson),
    cfWorker: /(^|\n)\s*"?main"?\s*[=:]/.test(wrangler) || hasFile(/(^|\/)functions\/.+\.(ts|js)$/) && found.has('cloudflare'),
    cfD1: /d1_databases/.test(wrangler),
    cfR2: /r2_buckets/.test(wrangler),
    expoUpdates: deps.has('expo-updates'),
  };

  // A Next.js app with no other host declared most often runs on Vercel. Say so instead of hiding it.
  const hosts = ['vercel', 'netlify', 'cloudflare'];
  if (deps.has('next') && !hosts.some((h) => found.has(h)) && !features.firebaseHosting) {
    found.set('vercel', { id: 'vercel', evidence: ['Next.js app with no host config found'], assumed: true });
  }
  if (found.has('expo-eas') && !deps.has('expo')) found.delete('expo-eas');

  const models: Record<string, string[]> = {};
  for (const svc of catalog) {
    if (!svc.models || !found.has(svc.id)) continue;
    const ids = [...svc.models].sort((a, b) => b.id.length - a.id.length);
    const hit = new Set<string>();
    for (const f of code) {
      for (const m of ids) {
        const re = new RegExp(`['"\`/]${m.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:-\\d{4,8}|-latest)?['"\`]`);
        if (re.test(f.text)) hit.add(m.id);
      }
    }
    if (hit.size) models[svc.id] = [...hit];
  }

  const FAMILY: Record<string, RegExp> = {
    openai: /['"`](gpt-[\w.-]{1,40}|o[134](?:-[\w-]{1,20})?)['"`]/g,
    anthropic: /['"`](claude-[\w.-]{1,40})['"`]/g,
    gemini: /['"`](gemini-[\w.-]{1,40})['"`]/g,
  };
  const unpricedModels: Record<string, string[]> = {};
  for (const [id, re] of Object.entries(FAMILY)) {
    const svc = catalog.find((s) => s.id === id);
    if (!svc?.models || !found.has(id)) continue;
    const known = svc.models.map((m) => m.id);
    const miss = new Set<string>();
    for (const f of code) {
      for (const m of f.text.matchAll(re)) {
        const name = m[1];
        if (!known.some((k) => name === k || name.startsWith(k + '-'))) miss.add(name);
      }
    }
    const names = [...miss].filter((n) => ![...miss].some((o) => o !== n && o.startsWith(n)));
    if (names.length) unpricedModels[id] = names.slice(0, 4);
  }

  const unsupported: string[] = [];
  if (scan.envNames.length === 0 && deps.size === 0) unsupported.push('No package.json found. Only JavaScript and TypeScript projects are read in this version.');

  const order = SIGS.map((s) => s.id);
  const services = [...found.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return { services, features, models, deps, unsupported, unpricedModels };
}
