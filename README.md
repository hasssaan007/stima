# Stima

**Know what your app will cost, and who can run up the bill, before your users find out.**

Stima reads the code of a JavaScript or TypeScript app and answers three questions:

1. **What will this cost to run** at 100, 1,000, 10,000 and 100,000 users?
2. **Who can run up the bill?** Which routes let a stranger, or any signed-up user, spend your money in a loop?
3. **What else is wrong?** Leaked keys, open database tables, unsigned payment webhooks and other problems common in apps built quickly with AI coding tools.

It prints the answer in the terminal and can write it as a review document (PDF or HTML) that you can hand to a client, a co-founder or an investor.

It runs on your machine. It needs no account and no API key, and it sends nothing anywhere.

*Stima* is Italian for an estimate and for an appraisal. The tool gives you both.

<p>
  <a href="docs/sample-review.pdf"><img src="docs/page-1.png" width="32%" alt="Cover of a Stima review: the monthly bill at each number of users"></a>
  <a href="docs/sample-review.pdf"><img src="docs/page-2.png" width="32%" alt="The bill by service, where the money goes, and when the free plans run out"></a>
  <a href="docs/sample-review.pdf"><img src="docs/page-3.png" width="32%" alt="The routes that can run up the bill, with a worst-case cost per hour"></a>
</p>

The pages above come from [`examples/recipe-box`](examples/recipe-box), a small made-up app with deliberate gaps. The full document is [`docs/sample-review.pdf`](docs/sample-review.pdf).

## Contents

- [Quick start](#quick-start)
- [What you get](#what-you-get)
- [Let your AI assistant fix it](#let-your-ai-assistant-fix-it)
- [Never lose an environment variable again](#never-lose-an-environment-variable-again)
- [Options](#options)
- [What it finds](#what-it-finds)
- [How the bill is estimated](#how-the-bill-is-estimated)
- [Changing the assumptions](#changing-the-assumptions)
- [Use it in CI](#use-it-in-ci)
- [Services covered](#services-covered)
- [Privacy](#privacy)
- [Limits you should know](#limits-you-should-know)
- [Questions](#questions)
- [Contributing](#contributing)

## Quick start

You need [Node.js](https://nodejs.org) 18 or newer.

Run it straight from GitHub, inside your app's folder:

```sh
npx github:hasssaan007/stima .
```

Or clone it once and keep it:

```sh
git clone https://github.com/hasssaan007/stima.git
cd stima
npm install
npm run build
node dist/src/cli.js path/to/your/app
```

To get the review document as well:

```sh
npx github:hasssaan007/stima . --report review.pdf
```

To try it on the example app in this repository:

```sh
node dist/src/cli.js examples/recipe-box --report review.pdf
```

## What you get

### In the terminal

```
MONTHLY BILL  (typical use, US dollars)
  active users               100           1,000          10,000         100,000
  Vercel                      $0             $40            $120            $347
  Supabase                    $0              $0             $25             $26
  OpenAI                      $2             $19            $189          $1,890
  Resend                      $0              $0             $20            $215
  TOTAL                       $2             $59            $354          $2,479
  light to heavy          $0-$29         $1-$373      $97-$3,286    $300-$31,326

WHERE THE FREE PLANS RUN OUT
  Vercel        at about 806 active users (requests)
  Resend        at about 1,018 active users (emails)
  Supabase      at about 2,414 active users (database size)

WHO CAN RUN UP YOUR BILL
  CRITICAL Paid AI call reachable without login
           app/api/chat/route.ts:8
           This API route makes a chat completion. No login check and no limit
           were found on the way there. Priced on gpt-4o-mini with 1,500 tokens
           in and 800 out per call.
           Worst case about $25 an hour if one script calls it 10 times a second.
           Fix: Check the signed-in user at the top of this API route and return
           401 when there is none, then add a per-user limit.

OTHER ISSUES IN THE APP
  HIGH     Webhook accepts unsigned events
           app/api/stripe/webhook/route.ts:1
  HIGH     Table "recipes" has no row level security
           supabase/migrations/001_init.sql:9
```

(Shortened. The real output also lists every service it found, what the numbers leave out, and the assumptions behind them.)

### As a document

`--report review.pdf` writes a review with these parts:

| Part | What it holds |
|---|---|
| Cover | The monthly bill at each number of users, the number of issues, and the costliest gap per hour |
| In short | One paragraph and a count of issues at each level |
| The bill | Cost per service at each size, the light-to-heavy range, cost per user, where the money goes, and when each free plan runs out |
| What it pays for | Every paid service found, the evidence for it, and the plan it needs at the largest size |
| Who can run up the bill | Each exposed route, with the file and line, a worst-case cost per hour and the fix |
| Other issues | Security, data and upkeep problems, each with the file and the fix |
| Fix first | The issues in order of how much is at stake |
| How this was made | What was read, the usage assumed, and the pricing page behind every figure |

The PDF is printed through Chrome or Edge if one is installed. If neither is found you get the HTML file, which prints to PDF from any browser. Set `STIMA_BROWSER` to the path of a browser to choose one yourself.

## Let your AI assistant fix it

Finding the problems is half the work. To hand the other half to the tool you already code with:

```sh
npx github:hasssaan007/stima . --fix stima-fixes.md
```

This writes one Markdown file that lists every issue, most serious first, with the file and line, what is wrong and what to do. It opens with rules for the assistant: read the file first, change only what the item needs, never print a secret, and say how to check each fix.

Paste it into Cursor, Claude Code, Copilot or any other assistant, or open it and work through it yourself. Then run Stima again to see what is left.

An example is in [`docs/sample-fixes.md`](docs/sample-fixes.md).

## Never lose an environment variable again

"It works on my machine" very often means one environment variable was never set on the host, or was spelt differently in the code. Stima reads every name the code asks for (`process.env`, `import.meta.env`, `Deno.env.get`) and checks them against your environment files.

It reports two things:

- **A likely misspelling.** The code reads `STRIPE_SECRET`, the file has `STRIPE_SECRET_KEY`.
- **Names that are written down nowhere.** No `.env.example` lists them, so a new deploy or a new teammate finds out one crash at a time.

And it can write the file for you:

```sh
npx github:hasssaan007/stima . --env-example .env.example
```

```sh
# Server only. Keep these secret.
# used in app/api/chat/route.ts and 1 more place
OPENAI_API_KEY=
# used in app/api/invite/route.ts
RESEND_API_KEY=

# Public. These are shipped to the browser or the device, so never put a secret here.
# used in lib/supabase.ts
NEXT_PUBLIC_SUPABASE_ANON_KEY=
```

It writes names only, never values. If the file already exists, your lines are kept and only the missing names are added. Names that the runtime or the host sets by itself (`NODE_ENV`, `VERCEL_URL` and the like) are left out.

## Options

| Option | What it does |
|---|---|
| `--report <file>` | Write the review document. The file name decides the format: `.pdf` or `.html` |
| `--users 500,5000` | Choose the user counts to estimate. Default: `100,1000,10000,100000` |
| `--fix <file>` | Write the fixes as a task list to paste into an AI coding assistant |
| `--env-example <file>` | Write the environment variable names the code reads to an example file. Names only, never values |
| `--md <file>` | Also write a Markdown report |
| `--json` | Print the full result as JSON, for scripts |
| `--fail-on <level>` | Exit with code 1 when an issue of this level or worse exists: `critical`, `high`, `medium` or `low` |
| `--no-color` | Plain text output |
| `-h`, `--help` | Show the help |

## What it finds

Every issue has one of four levels. Each paid-call issue also carries a worst-case hourly figure: the price of one call, times ten calls a second, for an hour.

### Who can run up the bill

| Issue | Level |
|---|---|
| A paid AI or SMS call that can be reached with no login and no limit | Critical |
| A secret key under a public prefix (`NEXT_PUBLIC_`, `EXPO_PUBLIC_`, `VITE_` and others) | Critical |
| A paid service called straight from code that runs on the user's device | Critical |
| A public email send with no limit | High |
| A login token that is read but never verified | High |
| A paid call that checks the user but has no rate limit or quota | Medium |
| A request that chooses which AI model runs | Medium |
| An AI call with no output limit | Low |

### Other issues

| Issue | Level |
|---|---|
| An API key, private key or Supabase service role key written into source | Critical |
| An admin database key used in code that runs on the device | Critical |
| A payment webhook with no signature check | Critical |
| Firebase rules that let anyone write | Critical |
| Supabase tables with no row level security | High |
| A write policy whose condition is `true` | High |
| A secrets file that git would commit | High |
| A default secret built into the code | High |
| SQL built by joining text | High |
| A public route that writes with admin database rights | Medium |
| A leftover test or debug route | Medium |
| Code that reads an environment variable under a different name than the environment file has | Medium |
| Raw HTML with no sanitiser, fixed local addresses, no tests, no lock file | Low |
| Environment variables that no example file lists | Low |

### How it decides a route is protected

Stima finds the entry points of your app: Next.js route handlers and server actions, Supabase edge functions, Netlify functions, Cloudflare Workers, Express and Hono routes, and Firebase functions.

For each one it follows the functions that the route actually calls, three levels deep. A login check inside a shared helper counts. A helper file that happens to contain a login check, but is never called by the route, does not.

Comments are ignored, so a note that says "rate limit this later" is not counted as a rate limit.

## How the bill is estimated

1. **Find the paid services.** From your dependencies, config files, the *names* of your environment variables, and provider addresses in the code.
2. **Model a user.** A typical user visits 12 times a month, views 6 pages and makes 15 backend calls per visit, makes 3 AI requests per visit, gets 3 emails and stores 2 MB of files a month. A light and a heavy user are modelled too, which gives the range.
3. **Pick a plan.** For each service and each size, the cheapest published plan that covers the usage, with its included amounts, its overage rates and any usage credit.
4. **Find the cliff.** The number of users at which each free plan stops being enough.

Prices live in [`data/prices.json`](data/prices.json). Each service records the pricing page it was read from and the date. Nothing in that file was written from memory.

## Changing the assumptions

The defaults are guesses. Put a `stima.config.json` in your app's folder to replace them with what you know:

```json
{
  "profile": { "sessions": 20, "aiCalls": 10, "tokensIn": 3000 },
  "plans": { "supabase": "pro" },
  "models": { "openai": "gpt-4o-mini" }
}
```

- `profile` changes how a typical user behaves.
- `plans` pins a service to a plan, for when you already pay for one.
- `models` sets the AI model to price, for when the code does not name it.

## Use it in CI

Fail a pull request when a serious issue appears:

```yaml
name: stima
on: pull_request
jobs:
  stima:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npx github:hasssaan007/stima . --fail-on high
```

## Services covered

**Priced:** Vercel, Netlify, Cloudflare, Supabase, Firebase, Neon, Upstash Redis, Clerk, Expo EAS, OpenAI, Anthropic, Google Gemini, Groq, Resend, SendGrid, Postmark, Twilio, Google Maps, Mapbox, Algolia.

**Found but not priced per user:** Stripe, OpenRouter, ElevenLabs, Replicate, Pinecone. The report shows their fee note in place of a figure.

## Privacy

- Stima makes no network requests. Prices come from the file in this repository.
- It reads the *names* of environment variables, never their values.
- If it finds a key written into source code, the report shows only the first few characters.
- The only other program it starts is your own browser, to print the PDF.

## Limits you should know

- **The bill is an order of magnitude, not a quote.** It depends on how your users behave. Replace the defaults with your own numbers when you have them.
- **The issue checks match patterns in code.** They can miss a real hole, and they can flag a route that is protected in a way they do not recognise. "Nothing found" is not proof that an app is safe, and this does not replace a security audit.
- **Only JavaScript, TypeScript and SQL are read.** If a project has a Python, Go or other backend, Stima says so and leaves that code out.
- **Row level security is read from SQL files only.** Tables secured in the Supabase dashboard are not visible to it.
- **Prices change.** The date they were read is printed in every report. If a figure is out of date, please correct it (see below).

## Questions

**Does it run my code?** No. It only reads files.

**Does it use an AI model?** No. The checks are plain rules, so the same code always gives the same report.

**Does it work on mobile apps?** It reads Expo and React Native projects. Map prices are for web use, so map figures for a mobile app are unreliable.

**A finding is wrong. What now?** Open an issue with the smallest piece of code that shows it. False alarms are treated as bugs.

## Contributing

The most useful contributions are:

- price corrections and new services in `data/prices.json`, with the pricing page you read
- login and rate-limit libraries that the scanner does not recognise yet
- false alarms and missed issues, with a small example

See [CONTRIBUTING.md](CONTRIBUTING.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Licence

[MIT](LICENSE). The fonts in `assets/` are under the SIL Open Font License; see [`assets/FONTS.txt`](assets/FONTS.txt).
