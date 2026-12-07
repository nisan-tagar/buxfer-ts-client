# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`buxfer-ts-client` is an npm library wrapping the [Buxfer REST API](https://www.buxfer.com/help/api), plus two CLI scripts that scrape the user's Buxfer rules from the web UI and apply them to transactions. Its main consumer is [moneyman](https://github.com/daniel-hauser/moneyman), which calls `addTransactions` with bank-scraped transactions.

## Commands

```bash
npm run build          # tsc → lib/ (CommonJS + .d.ts)
npm run lint           # prettier --check . (the only linter; no ESLint)
npm run lint:fix       # prettier --write .
npm test               # jest, all *.test.ts — see the live-API caveat below
npm run scrape:rules   # scrape Buxfer rules → .scrapedrules.json
npm run run:rules      # apply scraped rules to recent transactions (edits live data)
```

Single test file / single test:

```bash
npx jest src/test/transactionUtils.test.ts
npx jest -t "should create same hash for same transaction"
```

### Test caveats

- `transactionUtils.test.ts`, `ruleEngine.test.ts` and `index.test.ts` are offline and are the safe suites to run by default.
- `src/test/buxferApiClient.test.ts` is an integration suite against the **real Buxfer API**: it adds and deletes a transaction in a real account. It needs `src/test/.env.test` (gitignored, not present by default) with `TEST_USERNAME`, `TEST_PASSWORD`, `TEST_ACCOUNT_ID`. Without it, `npm test` fails on that suite.
- `transactionUtils.test.ts` uses `describe.only` and has one `it.skip` test whose fixtures (`mockAddedTrx.json`, `mockDbTrx.json`) are empty arrays.
- jest can't load jsdom (its dependencies are ESM-only), so a test that imports `src/index.ts` or `scrapeRules.ts` must mock it, as `index.test.ts` does.

### Script caveats

- `scrape:rules` and `run:rules` read `BUXFER_EMAIL` / `BUXFER_PASSWORD` from `.env` and require `config.rules.jsonc` in the project root (gitignored; schema documented in README.md). Both resolve paths from `process.cwd()`.
- `strip-json-comments` must stay on 3.x: later majors are ESM-only and the build emits CommonJS.
- `jsdom` is a runtime dependency, not a dev one — `index.ts` re-exports the scraper, so every consumer loads it.
- `npm run lint` currently reports pre-existing formatting issues in several files (the rule-engine sources and `buxferApiClient.ts` among them), so avoid `lint:fix` on the whole tree unless a reformat is intended — it will produce an unrelated diff.

## Architecture

All shared types live in `src/interface.ts`; `src/index.ts` is the public export surface (anything not re-exported there is not reachable by package consumers).

### API client (`src/client/`)

`BuxferApiClient.makeApiRequest` is the single choke point for all HTTP calls. It lazily logs in and re-logs in when the token is older than 30 minutes (`refreshToken` skips the `login` endpoint itself to avoid recursion), sends the token as both a Bearer header and a `token` query param, and unwraps Buxfer's `{ response: ... }` envelope. Each public `get*` method is a thin wrapper that picks one key off that response.

The non-trivial path is `addTransactions`:

1. Compute the min/max date of the incoming transactions (`getTransactionsDateRange`).
2. Fetch existing transactions for that range with `getTransactions` — a single call, so **at most 100 results** (no automatic pagination; this is the README's roadmap item and it bounds how reliable dedup is for large ranges).
3. `preprocessBuxferTransactions` (`transactionUtils.ts`) splits the input into three buckets: new, duplicated, and future-dated.
4. Only the new bucket is POSTed to `transaction_add`, in sequential batches of 20 parallel requests. A failed batch is counted in `failedBatches` rather than thrown.

Dedup rules worth knowing before changing them:

- Identity is `transactionHash`: date + accountId + description + **absolute** amount. The sign is ignored because the GET API returns positive amounts while callers supply signed ones.
- Transfers are matched specially: an existing transfer with the same date and absolute amount counts as a duplicate if the incoming `accountId` is either its `fromAccount` or `toAccount`, so both legs of a transfer collapse onto the one stored record.
- Future-dated transactions are never added (reported in `ignoredTransactionIds`), because the GET API doesn't return them and they therefore can't be deduplicated.

`BuxferTransaction` is one interface serving both the GET response shape and the POST payload (noted as a TODO in `interface.ts`). `toEditPayload` exists to strip GET-only fields before `transaction_edit`; a new writable field must be added there or edits will silently drop it. `editTransactionBulks` reuses `AddTransactionsResponse`, with edited IDs reported in `addedTransactionIds`.

### Rules (`src/rules/`)

Two independent halves joined by a JSON file of `BuxferRule[]`:

- **Scraper** (`scrapeRules.ts`, run by `runScrapeRules.ts`): Buxfer has no rules API, so this logs in through the *web* form (separate from the API token — cookie-based, success detected by a redirect to `/dashboard`) and parses the `/rules` HTML pages with jsdom, 10 rules per page. `FILTER_LABEL_MAP` and `ACTION_LABEL_MAP` translate the UI's label text into the typed `RuleFilter` / `RuleAction` values; labels missing from these maps are silently dropped, and the selectors are tied to Buxfer's current markup.
- **Engine** (`ruleEngine.ts`, run by `runRuleEngine.ts`): `applyRules` is a pure function — filters are ANDed within a rule, every matching rule is applied in order, and only transactions touched by at least one rule are returned. `lt`/`gt`/`lte`/`gte` compare dates as dates and everything else as numbers; `equals` is always a string comparison. The runner fetches the last `daysBack` days of transactions (again capped at 100), applies the rules, and pushes the results through `editTransactionBulks`.

Adding a filter operator or action type means touching three places: the union types in `interface.ts`, the label map in `scrapeRules.ts`, and the `switch` in `ruleEngine.ts` (the switches are exhaustive over the unions, so `tsc` flags a missing case).

## Conventions

- Strict TypeScript with `noUnusedLocals` / `noUnusedParameters` / `noImplicitReturns` — unused imports and variables fail the build.
- `tsconfig.json` has no `include`/`exclude`, so `tsc` also compiles `src/test` into `lib/`.
- Dates are `yyyy-MM-dd` strings throughout (`BUXFER_DATE_FORMAT`).
