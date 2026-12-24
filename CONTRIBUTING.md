# Contributing to Stima

Thank you for helping. Small, focused changes are the easiest to review.

## Set up

```sh
git clone https://github.com/hasssaan007/stima.git
cd stima
npm install
npm test
```

`npm test` builds the project and runs the tests. Please run it before you send a change.

To see your change on a real report:

```sh
node dist/src/cli.js examples/recipe-box --report review.pdf
```

## Where things live

| Path | What it does |
|---|---|
| `data/prices.json` | Every price, with the page it was read from and the date |
| `src/files.ts` | Walks the project and reads the files |
| `src/detect.ts` | Recognises paid services |
| `src/cost.ts` | The usage model and the plan arithmetic |
| `src/exposure.ts` | Finds routes that can run up the bill |
| `src/health.ts` | The wider issue checks |
| `src/env.ts` | Environment variable checks and the example file writer |
| `src/report.ts` | Terminal and Markdown output |
| `src/html.ts` | The review document |
| `test/stima.test.ts` | Tests |

## Correcting or adding a price

1. Read the figure on the provider's own pricing page. Do not use a blog post, a comparison site or memory.
2. Change `data/prices.json` and set `checked` for that service to the date you read the page.
3. Put the link to the page in your pull request.

## Reporting a false alarm or a missed issue

Open an issue with the smallest piece of code that shows the problem and what you expected. If you send a fix, add a test for it in `test/stima.test.ts`.

## Rules for new checks

- A check must say where the problem is (file and line) and how to fix it.
- A check that cannot be sure must say so in its text.
- Never print a secret. Show only the first few characters.
- No runtime dependencies and no network requests.
