# Changelog

## 0.5.0 (2026-12-24)

- Environment variable check: reports names the code reads that no example file lists, and likely misspellings between the code and the environment file.
- `--env-example <file>` writes or tops up an example environment file with the names the code reads. Names only, never values.

## 0.4.0 (2026-12-24)

- `--fix <file>` writes the fixes as a task list to paste into an AI coding assistant.
- Review document: larger cover figures, and issues with the same problem and fix are shown as one entry with a table.

## 0.3.0 (2026-12-24)

First public release.

- Monthly bill estimate at four user counts for 20 priced services, with a light-to-heavy range and the point where each free plan runs out.
- Exposure scan: paid AI, SMS and email calls that can be reached without a login or without a limit, each with a worst-case cost per hour.
- Wider checks: keys in source, Supabase tables without row level security, open Firebase rules, unsigned webhooks, admin database writes on public routes, and upkeep problems.
- Review document as PDF or HTML with `--report`.
- Markdown and JSON output, and `--fail-on` for CI.
- Prices read from each provider's pricing page on 2026-12-23.
