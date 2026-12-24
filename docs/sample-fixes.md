# Fixes for recipe-box

Paste this file into your AI coding assistant, or work through it yourself. It was written by Stima on 2026-12-24.

Fix the 8 issues below in this project, most serious first. Follow these rules:

- Read each file named before you change it. If the code is already protected in a way the note missed, say so and leave it alone.
- Change only what the item needs. Do not restructure other code.
- Use the login, rate-limit and validation tools the project already has before adding a new package.
- Never print, log or move the value of a secret. If a key is written in source, move it to an environment variable and tell me to rotate it.
- After each item, tell me what you changed and how I can check it.

## 1. Paid AI call reachable without login (critical)

Where:
- app/api/chat/route.ts:8

Problem: This API route makes a chat completion. No login check and no limit were found on the way there. Priced on gpt-4o-mini with 1,500 tokens in and 800 out per call.

Do: Check the signed-in user at the top of this API route and return 401 when there is none, then add a per-user limit.

## 2. Paid email call reachable without login (high)

Where:
- app/api/invite/route.ts:8

Problem: This API route makes an email send. No login check and no limit were found on the way there.

Do: If this has to be public (sign-up, contact form), add a rate limit per address and per IP, or a captcha. Otherwise check the signed-in user first.

## 3. Webhook accepts unsigned events (high)

Where:
- app/api/stripe/webhook/route.ts:1

Problem: No signature or shared-secret check was found in this API route. Anyone who knows the address can post a made-up event.

Do: Verify the sender signature or a shared secret before acting on the event.

## 4. Table "recipes" has no row level security (high)

Where:
- supabase/migrations/001_init.sql:9

Problem: No "enable row level security" statement was found for: recipes. Without it, anyone holding the public key that ships in your app can read and change every row through the Supabase API. This check reads only the SQL files in the project; tables secured in the dashboard are not visible to it.

Do: Run "alter table <name> enable row level security" for each table and add policies for who may read and write.

## 5. Paid AI call has no usage limit (medium)

Where:
- app/api/plan/route.ts:11

Problem: This API route checks the user and makes a chat completion, but no rate limit or quota was found. Anyone who signs up can call it in a loop. Priced on gpt-4o-mini with 1,500 tokens in and 2,000 out per call.

Do: Add a per-user rate limit or a daily quota before the paid call.

## 6. AI call has no output limit (low)

Where:
- app/api/chat/route.ts:8

Problem: No maximum output length is set, so one request can produce the longest answer the model allows.

Do: Set a maximum output token count that fits the feature.

## 7. No dependency lock file at the project root (low)

Where:
- package.json:1

Problem: Without a lock file every install can pull different package versions, so the app you tested may not be the app you deploy.

Do: Commit the lock file your package manager creates.

## 8. No .env.example lists the 5 environment variables the app needs (low)

Where:
- lib/supabase.ts:3

Problem: The code reads NEXT_PUBLIC_SUPABASE_ANON_KEY, NEXT_PUBLIC_SUPABASE_URL, OPENAI_API_KEY, RESEND_API_KEY, SUPABASE_SERVICE_ROLE_KEY. No example file lists them, so a new deploy or a new teammate finds out one crash at a time.

Do: Run stima with --env-example .env.example to write the missing names. It writes names only, never values.
