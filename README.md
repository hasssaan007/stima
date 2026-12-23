# Vaglio

*Passare al vaglio*: Italian for putting something through the sieve, to see what holds up.

Reads your app's code and answers two questions before your users do:

1. **What will this cost to run** at 100, 1,000, 10,000 and 100,000 users?
2. **Who can run up the bill?** Which routes let a stranger, or any signed-up user, spend your money in a loop?
3. **What else is wrong?** Leaked keys, open database tables, unsigned payment webhooks and other problems common in apps built quickly with AI tools.

It prints the answer in the terminal and can write it as a formal review document (PDF or HTML) to hand to a client, a co-founder or an investor.

It runs on your machine, needs no account and sends nothing anywhere.

```
MONTHLY BILL  (typical use, US dollars)
  active users               100           1,000          10,000         100,000
  Vercel                      $0             $40            $120            $347
  Supabase                    $0              $0             $25             $26
  OpenAI                      $2             $19            $189          $1,890
  TOTAL                       $2             $59            $334          $2,264
  light to heavy          $0-$29         $1-$353      $77-$3,251    $265-$30,766
  - Vercel: Pro at 100,000 users, mostly requests
  - Supabase: Pro at 100,000 users, mostly database size
  - OpenAI: gpt-4o-mini at 100,000 users

WHERE THE FREE PLANS RUN OUT
  Vercel        at about 806 active users (requests)
  Supabase      at about 2,414 active users (database size)

WHO CAN RUN UP YOUR BILL
  CRITICAL Paid AI call reachable without login
           app/api/chat/route.ts:5
           This API route makes a chat completion. No login check and no limit were found on the way there. Priced on gpt-4o-mini with 1,500 tokens in and 800 out per call.
           Worst case about $25 an hour if one script calls it 10 times a second.
           Fix: Check the signed-in user at the top of this API route and return 401 when there is none, then add a per-user limit.

  LOW      AI call has no output limit
           app/api/chat/route.ts:5
           No maximum output length is set, so one request can produce the longest answer the model allows.
           Fix: Set a maximum output token count that fits the feature.
```

## Use

```
git clone <this repo> && cd vaglio
npm install && npm run build
node dist/src/cli.js path/to/your/app
```

Options: `--report review.pdf` (or `review.html`) for the review document, `--users 500,5000` to pick the user counts, `--json` for machine output, `--md report.md` for a Markdown report, `--fail-on high` to exit 1 in CI when a finding of that level or worse exists.

## What it finds

| Finding | Level |
|---|---|
| A paid AI or SMS call that can be reached with no login and no limit | critical |
| A secret key under a public prefix (`NEXT_PUBLIC_`, `EXPO_PUBLIC_`, `VITE_` and others) | critical |
| A paid service called straight from code that runs on the user's device | critical |
| A public email send with no limit; a token that is read but never verified | high |
| A paid call that checks the user but has no rate limit or quota | medium |
| A request that chooses which AI model runs | medium |
| An AI call with no output limit | low |
| An API key, private key or Supabase service role key written into source | critical |
| An admin database key used in code that runs on the device | critical |
| A payment webhook with no signature check; Firebase rules that let anyone write | critical |
| Supabase tables with no row level security; a write policy whose condition is `true` | high |
| A secrets file git would commit; a default secret built into the code; SQL built by joining text | high |
| A public route that writes with admin database rights; a leftover test route | medium |
| Raw HTML with no sanitiser, fixed local addresses, no tests, no lock file | low |

Each paid-call finding carries a worst-case hourly figure: the price of one call, times ten calls a second.

The PDF is printed through Chrome or Edge if one is installed; without one you get the HTML, which prints to PDF from any browser.

It follows the functions a route actually calls, so a login check inside a shared helper counts, and a helper file that only happens to contain one does not.

## How the bill is estimated

It finds the paid services from your dependencies, config files, environment variable **names** (values are never kept) and the provider URLs in your code. It then applies a usage model (visits, page views, backend calls, AI requests, emails per user) at three intensities and picks the cheapest plan that fits at each size.

Every assumption can be changed in `vaglio.config.json`:

```json
{
  "profile": { "sessions": 20, "aiCalls": 10, "tokensIn": 3000 },
  "plans": { "supabase": "pro" },
  "models": { "openai": "gpt-6-luna" }
}
```

Prices live in [`data/prices.json`](data/prices.json). Each service records its pricing page and the date it was read. Nothing in that file was written from memory.

Covered: Vercel, Netlify, Cloudflare, Supabase, Firebase, Neon, Upstash Redis, Clerk, Expo EAS, OpenAI, Anthropic, Google Gemini, Groq, Resend, SendGrid, Postmark, Twilio, Google Maps, Mapbox, Algolia. Detected but not priced per user: Stripe, OpenRouter, ElevenLabs, Replicate, Pinecone.

## Limits you should know

- The bill is an order of magnitude, not a quote. It depends on how your users behave, and the defaults are guesses you should replace with your own numbers.
- The risk check is pattern matching. It can miss a hole and it can flag a route that is protected in a way it does not recognise. "Nothing found" is not proof that an app is safe.
- Only JavaScript and TypeScript are read. If a project has Python, Go or another backend language, the tool says so and leaves that code out.
- Prices change. If a figure is out of date, fix `data/prices.json` and send a pull request with the page you read it from.

## Contributing

The most useful contributions are price corrections, new services in `data/prices.json`, and new guard patterns (auth and rate-limit libraries the scanner does not recognise yet). Run `npm test` before sending a change.

MIT licence.
