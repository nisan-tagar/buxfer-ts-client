# Buxfer → Goaldy ETL — design

Status: **approved by the owner 2026-12-06** · companion spec on the Goaldy side: `goaldy-app/docs/work/buxfer-etl-api/spec.md`

## 1. Intent

Buxfer is the paid, daily system of record while Goaldy (a self-hosted household finance app, a sibling checkout `../goaldy-app`) is being built and changed in breaking ways. The ETL lets the owner refill any Goaldy instance from real Buxfer data in one command, instead of clicking through Goaldy's file-import screens after every reset. It is two independent stages:

1. **Extract**: pull everything Buxfer holds into a dated, self-contained JSON snapshot on disk.
2. **Load** (optional): push a snapshot into a Goaldy instance through Goaldy's public REST API, safely re-runnable.

A second purpose, stated by the owner: the load stage is written the way any outside user's ETL against Goaldy would be, so every gap it hits is fixed in Goaldy as a general, documented API capability, never as a Buxfer special case.

## 2. Goals, non-goals, anti-goals

**Goals**

- One command from "fresh Goaldy" to "all my history loaded", and the same command re-run against a populated Goaldy without creating duplicates.
- Snapshots that are complete archives of a Buxfer account (useful after Buxfer is gone).
- Account types, currencies and account numbers carried across, so Goaldy, Buxfer and moneyman agree on which account is which.
- Transfers arrive as transfers, tags arrive with their transactions, balances are right after the load.

**Non-goals**

- Syncing Goaldy edits back to Buxfer. One direction only.
- Loading Buxfer _rules_ into Goaldy's rules engine (extracted and archived, not loaded; see §9).
- Live, scheduled syncing. The ETL is run by hand.
- Supporting other Buxfer users' setups beyond what the public API and `apix` return generically.

**Anti-goals** (a technically working ETL that does these has failed)

- Duplicating transactions on a re-run, or deleting anything in Goaldy.
- Overwriting work done by hand in Goaldy (tags, review answers, accounts) unless the caller asked for it with a flag.
- Guessing an account's type, or silently mapping an unknown Buxfer type to `checking`.
- Keeping state about previous runs on disk and reasoning from it. Every load is a stateless replay of one snapshot against Goaldy as it is now.

## 3. Constraints

- **Goaldy identity is the natural key** `(account, date, amount, currency, lower(trim(description)))` plus an ordinal. Goaldy has explicitly decided against identity by provider id (`identity-is-derived-not-stored.md`). The ETL honours this and asks for no "update my record" contract. Consequence accepted by the owner: a description, amount or date edited in Buxfer after a row was loaded lands as a second row. "Description out of the natural key" is noted as a possible future Goaldy change, not part of this work.
- **Goaldy's own rules** apply to the people building this: never touch its real ledger `data/goaldy.db`, never use port 3000, demo data via `pnpm demo:seed`. The ETL knows Goaldy only as a base URL and a bearer token from config.
- **Buxfer public API**: 100 transactions per page (`page=N`), `numTransactions` arrives as a _string_, amounts are always positive with direction in `type`, no account type, no currency on a transaction, token lifetime and rate limits undocumented. The observed GET shapes (not the documented ones) are the contract; see §6.
- **Buxfer `apix`** (the JSON backend of its web UI, undocumented, found by reading the login page's inline JavaScript) is used read-only, through one login per run, and isolated in one module. It may change without notice.
- Credentials: `BUXFER_EMAIL` / `BUXFER_PASSWORD` in `.env` (as today); Goaldy bearer token in an env var named by the config. Nothing secret in the snapshot or the config.
- This repo stays a CommonJS TypeScript library; `strip-json-comments` stays on 3.x.

## 4. Decisions (as decided with the owner)

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Why                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| D1  | Buxfer is the source of truth during the migration; the ETL is one-way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Owner still pays for and uses Buxfer daily.                                                                                                                                                                                                                                                                                                                 |
| D2  | Load goes through Goaldy's entity endpoints (accounts, tags, bulk ingest, balances, budgets), not through the file-import engine (`POST /api/import/commit`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | It is the surface other people will write against; the balance step needs those endpoints anyway; types can be generated from `/api/openapi.json` so a breaking Goaldy change is a compile error here. Gives up import's atomic commit, Undo and rehearsal preview; `--dry-run` and the wipe-and-reload loop cover that.                                    |
| D3  | Transaction identity is Goaldy's natural key, unchanged. Re-runs replay through bulk ingest: new rows added, held rows skipped, nothing deleted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Settled institution transactions do not change; Goaldy owns categorisation.                                                                                                                                                                                                                                                                                 |
| D4  | Only settled transactions are loaded: Buxfer status `cleared` **or `reconciled`** (reconciled is "cleared and checked"), and not future-dated. Pending ones stay in the snapshot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Pending amounts and descriptions still move; status is not part of the key.                                                                                                                                                                                                                                                                                 |
| D5  | Tags travel on the ingest item. Batch option `onExisting.tags = keep \| replace`; ETL flag `--tags`, default `replace` while Buxfer is where tagging happens, flipped to `keep` at cutover. An item with no tags never clears existing tags.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Both behaviours are right at different times; the caller chooses per run.                                                                                                                                                                                                                                                                                   |
| D6  | A two-sided Buxfer transfer becomes two ingest items with the same `transfer.group`; Goaldy links them through `linkPair`. One-sided Buxfer transfers (only `fromAccount` or `toAccount`) become one `transfer`-typed row and are left to Goaldy's matcher.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A caller that knows two legs belong together should be able to say so; Goaldy's matcher remains the policy for everything unhinted.                                                                                                                                                                                                                         |
| D7  | Account association is by institution account number first, then exact case-insensitive name, then create; a config override map is the escape hatch. No Buxfer id is stored in Goaldy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `accountNumber` is unique in Goaldy and what moneyman keys on; three systems agree on one identity.                                                                                                                                                                                                                                                         |
| D8  | Account type comes from `apix` (`GET /apix/accounts`), mapped one-to-one onto Goaldy's seven types. An unmapped type is reported and refused, never guessed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The public API has no type; the owner's seven Buxfer types map exactly.                                                                                                                                                                                                                                                                                     |
| D9  | Balances are written **after** transactions, through one account-level Goaldy endpoint that dispatches on basis (ledger → adjustment row, valued → valuation). First write on a ledger account is an _opening_ balance dated before its earliest transaction.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Prevents false adjustments; keeps nine years of balance history right; idempotent by construction (zero delta writes nothing, valuation upserts per day).                                                                                                                                                                                                   |
| D10 | Extract pulls the **whole history** by default (no date filter); `--from` is an optional narrowing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Owner has no data before 2017 but wants no hard limit.                                                                                                                                                                                                                                                                                                      |
| D11 | Extract everything Buxfer has (accounts, tags, transactions, rules, budgets). Load phase 1: accounts, tags, transactions, balances. Load phase 2: budgets. Rules are archived only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Rules would seed Goaldy's engine with Buxfer-shaped actions and fight `--tags replace`; budgets map cleanly.                                                                                                                                                                                                                                                |
| D12 | The ETL keeps no memory of past runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Owner rejected drift detection based on local state.                                                                                                                                                                                                                                                                                                        |
| D14 | **Descriptions are natural-key fields and no client may rewrite them.** moneyman's Buxfer storage currently writes `description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | memo`; the ETL reverses that for rows moneyman tagged (`added-by-moneyman-etl`), moving the memo to Goaldy `notes`, so historical rows get the key a raw moneyman feed into Goaldy produces. moneyman itself stops joining (separate PR, below). This repo's `run:rules`skips description-altering Buxfer rule actions unless`--allow-description-actions`. | Owner's decision after the cutover-overlap question: the same purchase must have the same key whichever path it took. |
| D15 | **Valued accounts get a valuation history, not just today's figure.** Buxfer records every value change of a House, Pension or Loan account as a one-sided `transfer` row ("Balance adjustment", "Opening balance", "Equity Appraisal"). The ETL rebuilds the running balance of such an account from its rows and writes one Goaldy valuation per balance-changing day through the existing bulk `PUT /api/accounts/:id/valuations`, plus a point dated the snapshot day. Those one-sided rows are **not** loaded as transactions; two-sided transfers touching the account (mortgage payments, pension deposits from checking) still are. Investment accounts get only the snapshot-day valuation; their trades move cash into positions, not value. | Nine years of property, mortgage and pension history become Goaldy's balance history instead of a single point; idempotent (one valuation per account per day, `unchanged` on replay).                                                                                                                                                                      |
| D13 | Everything Buxfer's public API lacks comes from its internal JSON API (`apix`) through one client module, `src/apix/`. No HTML scraping remains, and the word "scraper" leaves the code, scripts and docs: these are internal API calls, named by the entity they extract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Rules and account details both come from `apix` as JSON; the HTML rules scraper is broken and redundant.                                                                                                                                                                                                                                                    |

## 5. Architecture

```
            ┌────────────── extract ──────────────┐        ┌──────────────── load ────────────────┐
 Buxfer API ─┤ accounts, tags, transactions, budgets│        │ 1 resolve accounts   (GET/POST/PATCH) │
 Buxfer apix─┤ account type+status, rules           ├─ snapshot ─┤ 2 tag tree           (GET/POST)       ├─ Goaldy
            │ merge → snapshots/<ts>/*.json        │        │ 3 ingest transactions (POST array)    │   REST
            └──────────────────────────────────────┘        │ 4 balances           (PUT …/balance)  │
                                                            │ 5 budgets            (GET/PUT …/budget)│
                                                            └───────────────────────────────────────┘
```

### 5.1 Code layout (this repo)

```
src/
  client/        BuxferApiClient (+ getAllTransactions paging helper), transactionUtils     — public API
  apix/          Buxfer internal API (the web UI's JSON backend), read-only:
                 session.ts   POST /apix/session → cookie jar, one login per run
                 accounts.ts  GET /apix/accounts → BuxferAccountDetails { id, type, typeName, sectionName, status, bank }
                 rules.ts     GET /apix/rules    → BuxferRule[] (replaces the HTML parser in src/rules/scrapeRules.ts)
                 paging.ts    navStart/numTotalItems paging shared by both
                 fixtures-based tests from masked recorded responses
  etl/
    extract/     pull.ts (API + apix → snapshot), snapshot.ts (layout, manifest, atomic write)
    map/         accounts.ts, transactions.ts, tags.ts, budgets.ts — pure functions snapshot → Goaldy requests
    load/        goaldyClient.ts (typed fetch, generated types), resolveAccounts.ts, loadTags.ts, loadTransactions.ts, loadBalances.ts, loadBudgets.ts, report.ts
    cli.ts       `etl extract | load | run`
  rules/         ruleEngine.ts and runRuleEngine.ts unchanged; scrapeRules.ts is deleted (see "Extraction refactor" below)
```

**Extraction refactor (part of Phase 0).** The HTML rules scraper is removed, not repaired: `GET /apix/rules`
returns every rule as structured JSON (`{ id, data: { filters: [{ filter, matchType, value }], actions: [{ action, value }] }}`),
so `src/apix/rules.ts` maps that shape onto the existing `BuxferRule` / `RuleFilter` / `RuleAction` types with a
label table in the role today's `FILTER_LABEL_MAP` / `ACTION_LABEL_MAP` play, built from a recorded fixture of the
owner's 246 rules. Consequences:

- `npm run scrape:rules` becomes `npm run extract:rules` (same output file, same config key, for the `run:rules` engine). The old script name is removed; README and CLAUDE.md change with it.
- The public export `scrapeAllRules` stays for one minor version as a deprecated alias of `extractRules` (this is a published library), then goes.
- `jsdom` and `@types/jsdom` are dropped from the dependencies once nothing parses HTML.
- Naming rule for the whole stack: a module is named by the entity it extracts and the API it uses (`client/` = public API, `apix/` = internal API); nothing is called a scraper.

Mapping is pure and tested from fixtures; I/O lives at the edges. `src/index.ts` exports the ETL's public pieces (`extractSnapshot`, `loadSnapshot`, the mapping functions) so moneyman-style consumers can reuse them.

### 5.2 Stage 1: extract

1. Public API login; pull `accounts`, `tags`, `budgets`, then `transactions` with no date filter unless `--from`: page from 1, reading `Number(numTransactions)` on **every** page; a later page whose total differs from page 1's, or a final deduped count that differs from the total, means a transaction landed mid-pull: re-pull once from page 1, and if it happens again fail the extract naming both figures (a page that adds no new ids also ends the attempt, so a misbehaving `page` parameter cannot loop). Comparing only the first page's total was found insufficient at final review: dedupe absorbs a shifted row and the counts agree while a row is missing.
2. `apix` session login; `GET /apix/accounts` and `GET /apix/rules` (both paged by `navStart`/`listSize` as returned; `listSize` is not honoured as a request parameter, page until `numTotalItems`).
3. Merge: `accounts.json` = public API account + `{ typeName, type, sectionName, status, bank }` from `apix` by id. Currency from the public API (explicit `ILS`); `apix` returns `null` for default-currency accounts.
4. Write to `snapshots/<ISO timestamp>.tmp/`, then rename to `snapshots/<ISO timestamp>/`. A snapshot is complete or absent.

`manifest.json`: `{ pulledAt, range: { from } | null, counts, libraryVersion, defaultCurrency }`. Other files: `accounts.json`, `tags.json`, `transactions.json` (public GET shape, as returned, including pending and future-dated), `rules.json` (**mapped `BuxferRule[]`**, one format shared with the rule engine's `.scrapedrules.json`; a filter or action the mapper does not recognise is kept as `{ raw }` so the archive loses nothing), `budgets.json`. `defaultCurrency` is the public-API currency of any account whose `apix` currency is `null` (Buxfer reports `null` for the default currency); it is the currency of budgets. `snapshots/` is gitignored.

### 5.3 Stage 2: load, in order

Every step is idempotent on Goaldy's side; a failure stops the run (fail loud, fix, re-run). Any Goaldy 4xx/5xx is fatal except where a step says otherwise.

1. **Resolve accounts** (`resolveAccounts.ts`). An account whose `apix` `status` is not `active` is created **archived** (Goaldy keeps its history and transfer legs out of the way; `POST /api/accounts` then `POST /api/accounts/:id/archive`), never skipped by default. For each snapshot account, in order: config override (`goaldyAccountId` or `"skip"`) → Goaldy `accountNumber` equal to the number extracted from the Buxfer name → exact case-insensitive name → create. Refusals that stop the run before any write: two Buxfer accounts extracting the same number; a match whose Goaldy currency ≠ Buxfer currency; a match whose Goaldy type ≠ mapped Buxfer type; an unmapped Buxfer type. On a name match with an empty Goaldy `accountNumber`, PATCH the number in. Nothing else on an existing account is updated. Created accounts get name, type, currency, number, `bank.name` as institution; no opening balance here (§4 D9).
2. **Tag tree** (`loadTags.ts`). `GET /api/tags/tree`; create missing tags parents-first with `POST /api/tags`. Goaldy matches tags by path, case-insensitively; the ETL builds paths from `tags.json` via `parentId`, joined with `/`.
3. **Transactions** (`loadTransactions.ts`). Map (§7), keep cleared and not future-dated, sort oldest first, group by Buxfer id so both legs of a hinted transfer are always in the same request, batch at 500 items, `POST /api/transactions` with `{ items, options: { onExisting: { tags } } }`. Collect `created`, `skipped`, `errors`, `toReconcile`, `transfers`. Row-level `errors` are reported, not fatal.
4. **Balances** (`loadBalances.ts`). Two branches by the mapped Goaldy type:
   - **Valued accounts of type `real_estate`, `retirement`, `loan`** (D15): sort the account's snapshot rows by date; signed amount per row = `+amount` when this account is the `toAccount`, `−amount` when it is the `fromAccount`; running balance ends at Buxfer's current `balance`, so `value(after row r) = balance − Σ signed(rows after r)`. Emit one valuation per day on which the balance changed (end-of-day value), plus `{ asOfDate: pulledAt, value: balance }`, and write them in one bulk `PUT /api/accounts/:id/valuations` call (≤ 500 per call, chunked), reporting `created / updated / unchanged`. The value is passed as Buxfer holds it; Goaldy stores a liability negative whichever sign arrives. An account whose `postLoanInterest` is on would post interest on each historical write; the ETL creates accounts with it off and the report warns if it is on.
   - **Everything else** (`checking`, `savings`, `credit`, `investment`): `PUT /api/accounts/:id/balance` with `{ asOfDate: <manifest.pulledAt date>, value: <balance as of the loaded set>, method: "auto", source: "scraper" }` (`source` here is Goaldy's valuation provenance; the _transactions'_ `source` is `"buxfer"`). The balance sent is Buxfer's balance: the withheld legs (pending, future-dated, unmapped types) did move the real account, so Goaldy's adjustment absorbs them and any unknown gap, and is recomputed on every run. The `--dry-run` prints, per ledger account, Buxfer balance, loaded sum, expected adjustment (balance minus loaded sum) and withheld sum. A Goaldy validation rejection (HTTP 400) of one account's balance or valuations is recorded in the report and the load continues; an asset-type valuation point below zero is dropped and counted (loans pass through, Goaldy normalises their sign). Report per account what Goaldy did (opening / adjustment with delta / valuation created|updated|unchanged). A non-zero adjustment delta on a ledger account on a re-run is a warning: Goaldy and Buxfer disagree on the rows.
5. **Budgets** (`loadBudgets.ts`, phase 2). For each Buxfer budget that names exactly one tag which is a leaf in Goaldy and whose period maps: read the tag's open generation; write `PUT /api/tags/:id/budget` only when amount, currency or period differ, with no `startDate` (Goaldy anchors it). Everything else is reported and skipped.

`--reset` runs Goaldy's existing financial-data wipe (`DELETE /api/data { confirm: "DELETE" }`) before step 1. `--dry-run` runs step 1's resolution read-only, maps everything, and prints the resolution table plus planned counts without writing.

### 5.4 CLI and config

```
npm run etl -- extract [--from YYYY-MM-DD] [--out snapshots/]
npm run etl -- load    --snapshot <dir|latest> [--tags keep|replace] [--dry-run] [--reset] [--skip budgets]
npm run etl -- run     (extract, then load latest)
```

`config.etl.jsonc` (gitignored; schema in `src/etl/config.ts`):

```jsonc
{
  "goaldy": { "baseUrl": "http://localhost:3100", "tokenEnv": "GOALDY_TOKEN" },
  "load": { "tags": "replace" },
  "accounts": {
    "1000001": { "goaldyAccountId": "acc_…" }, // explicit association
    "1000002": "skip", // leave this Buxfer account out
  },
}
```

### 5.5 Reporting

A load ends with one report (stdout, and `report.json` beside the snapshot): accounts (matched by number / by name / created / skipped / conflicts), tags created, transactions (created / skipped / errors / toReconcile), transfers (hinted linked / already linked / unresolved with reasons / matcher review count), balances per account, budgets (set / unchanged / skipped with reason). `--dry-run` prints the same structure with planned counts.

## 6. Buxfer facts the design relies on (observed 2026-11, 19 accounts, 104 transactions in 30 days)

- `GET /api/accounts` items: `id, name, bank, balance, currency, lastSynced, totalCreditLine`. No type.
- `GET /api/transactions` items: `id, description, date (YYYY-MM-DD), type, transactionType, amount (positive), expenseAmount, accountId, accountName, tags (comma string), tagNames (array), status (cleared|pending), isPending, isFutureDated, fromAccount?, toAccount?`. Observed `type` values: `expense`, `income`, `transfer`, `investment purchase`, `investment sale`, `dividend` (spaces, not the `investment_buy` vocabulary of the POST API). Two-sided transfers carry both `fromAccount` and `toAccount` and no `accountId`; one-sided transfers carry one of them, and the owner's data shows pairs of one-sided transfers that are really one movement recorded by two bank scrapes.
- `GET /api/tags` items: `id, name, parentId (-1 at root), relativeName`. Transactions may reference account ids that `accounts.json` no longer lists (closed or deleted): these are reported with their row counts, never invented, and their rows are withheld as `account absent from Buxfer` until the owner maps each id in config (`"skip"`, `{ goaldyAccountId }` or `{ create: { type, currency } }`). A `create` entry first looks for an existing Goaldy account (live or archived) with the same normalised name, so a re-run matches the account it created earlier; a type or currency difference refuses, and only when none exists is the account created. Ids are numbers throughout (accounts, tags, budgets, transactions; the ETL normalises them with `String()`). `name` is the full path with `/` separators (`"Kids / Activities"`), `relativeName` the leaf label; transaction `tagNames` carry the full-path names, so two same-named leaves under different parents do not collide.
- Paging: `page=N`, 100 per page, `numTransactions` is a string. **Verified 2026-12-06**: with no `startDate`/`endDate` the query covers the whole history (`numTransactions` 5751, identical to `startDate=2000-01-01` and `2017-01-01`); there is no default window. The owner's history holds 1 `reconciled` row and 0 `pending` at the time of checking.
- `apix`: `POST https://www.buxfer.com/apix/session` with JSON `{ email, password }` → session cookies (`PHPSESSID`, `deviceId`, AWS ALB cookies) and a session document. `GET /apix/accounts` → `{ items, numTotalItems, listSize, navStart }`, item adds `type` (code), `typeName`, `sectionName`, `status`, `bank {id,name,…}`, `balanceInDefaultCurrency`, `syncId`. Owner's types: Checking(0), Savings(1), Credit card(2), Investment(4), Loan(5), House(8), Pension(21). `GET /apix/rules` → structured `{ id, data: { filters[], actions[] } }`. `GET /apix/transactions` has per-row `currency`, signed `amount`, `amountType` (`transfer_one_way`), `memo`, `isSplit` but pages 10 at a time: not used for the bulk pull. `GET /apix/holdings` is blocked on the owner's plan (`accessControl.block`).
- The old HTML login (`GET /login` → hidden fields → `POST /w/login`) is broken: `/login` now 301s to a JavaScript page. `scrapeRules.ts` is therefore broken today; it is replaced by `src/apix/rules.ts` (D13), not repaired.
- **Unverified**: how a transfer between accounts of different currencies is represented (none in the sampled data; the owner says Buxfer asks for a rate). Settle on the first full extract: the mapper must refuse, with a report line, any transfer whose two accounts differ in currency until that rule is written.

## 7. Mapping

**Account type** (`apix.typeName` → Goaldy): Checking→`checking`, Savings→`savings`, Credit card→`credit`, Investment→`investment`, Loan→`loan`, House→`real_estate`, Pension→`retirement`. Anything else → refused (D8).

**Account number**: the leading digit run of the Buxfer name, at least 4 digits, kept as a string (`057310-Example Bank Everyday` → `"057310"`); none → `null`. The owner's names follow moneyman's `<number>-<bank> <label>` convention, so this should equal the number moneyman writes to Goaldy; the `--dry-run` resolution table is where that is confirmed. A number shared by two or more non-overridden snapshot accounts (a bank prefix, not an identifier) is ignored for each of them: no number match, `accountNumber: null` on a created account, no number patch on a name match, and a `duplicate account number <n> ignored for <buxferId>` warning in the report.

**Transaction** (Buxfer GET → Goaldy ingest item). `account_id` = resolved Goaldy id of `accountId` (or of the from/to account for transfer legs); `date` as is; `currency` = the account's currency; `description` as is; `external_id` = Buxfer `id`; `source` = `"buxfer"`; `status` = `cleared`; `tags` = paths of `tagNames` (empty → field omitted).

| Buxfer `type`                                                                                             | Goaldy `type`                                                                                                                     | sign of `amount` |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `expense`                                                                                                 | `expense`                                                                                                                         | −                |
| `income`                                                                                                  | `income`                                                                                                                          | +                |
| `refund`                                                                                                  | omitted (Goaldy types by sign)                                                                                                    | +                |
| `transfer`, two-sided                                                                                     | two items, both `transfer`, same `transfer.group = "buxfer:<id>"`: − in `fromAccount`, + in `toAccount`, same amount and currency | ∓                |
| `transfer`, one-sided                                                                                     | one item, `transfer`, no hint: − if only `fromAccount`, + if only `toAccount`                                                     | ∓                |
| `investment purchase`                                                                                     | `investment`, `investment_type: buy`                                                                                              | −                |
| `investment sale`                                                                                         | `investment`, `investment_type: sell`                                                                                             | +                |
| `dividend`                                                                                                | `investment`, `investment_type: dividend`                                                                                         | +                |
| anything else (`sharedBill`, `paidForFriend`, `loan`, `settlement`, `capital gain/loss`, `reinvestment`…) | not loaded; counted and listed in the report                                                                                      |                  |

Zero amounts are dropped with a report line (Goaldy refuses them). Tag names that resolve to more than one tag path are reported and the row is loaded untagged.

- **One-sided transfer rows in a `real_estate`, `retirement` or `loan` account are value observations, not transactions** (D15): they feed the valuation series and are not ingested. Two-sided transfers touching such an account are ingested as legs like any other.
- **Buxfer's two adjusters in a ledger account** (`checking`, `savings`, `credit`): a one-sided transfer row whose description is exactly Buxfer's generated `Opening balance` is ingested with `adjustmentKind: "opening"`, and one described exactly `Balance adjustment` with `adjustmentKind: "balance"`, dated as Buxfer dates them (Goaldy spec §1). Goaldy's pairing predicate excludes adjustment rows, so they never appear as orphan transfers. Any other one-sided transfer in a ledger account is an ordinary one-sided `transfer` row.
- **A transfer leg in an account that is skipped, unresolved or not loaded** (config `"skip"`, or the other account refused): the surviving leg is loaded as a one-sided `transfer` row with no hint, exactly like a Buxfer one-sided transfer. The money did leave or enter the kept account; Goaldy's Review can mark it as an outside transfer.
- **A two-sided transfer whose accounts differ in currency** is skipped with a report line until §6's open question is settled; the run continues, and the balance step absorbs the gap into that account's adjustment, which the report shows.
- Both legs of a hinted transfer carry the same `external_id`; Goaldy has no uniqueness on `(source, external_id)` by decision, so this is allowed. An `investment` item needs only `investment_type`; securities and positions are a separate Goaldy concept the ETL does not touch.
- **Credit-card balances**: Goaldy's balance endpoint takes a ledger account's balance as the ledger holds it (money owed is negative). The mapper converts Buxfer's credit-card balance to that sign; Buxfer's own convention is verified from the first snapshot (`map/accounts.ts`, with a test).

**Budget** (Buxfer → `PUT /api/tags/:id/budget`): `tagId` (a budget has exactly one tag) must be a tag that is a Goaldy leaf; `limit` → `amount` in the budget's currency (Buxfer's default currency); `(periodSize, periodUnit)` `1 month`→`monthly`, `1 week`→`weekly`, `2 week`→`biweekly`, `3 month`→`quarterly`, `1 year`→`annually`, else skipped (as are `type` other than 1 and budgets whose `stopDate` is past; `period` is a display label and is not parsed); `type: "expense"`; no `startDate`.

## 7b. Description integrity across the three systems

The natural key includes the description, so any client that rewrites descriptions makes the same purchase look like two transactions. Findings and rules:

- **Goaldy** rules cannot touch descriptions today (actions: `set_tag`, `add_label`, `set_type`, `set_investment_type`, transfer accounts, `set_merchant`, `set_notes`), and its moneyman adapter stores `description` raw and `memo` as `notes`. Nothing to change.
- **moneyman → Buxfer** (`src/bot/storage/buxfer.ts` in the owner's fork, a sibling checkout `../moneyman`) sends `description: [description, memo].join(" | ")` and tags every row `added-by-moneyman-etl`. Separate PR on moneyman, after this library publishes: send the raw description; drop the memo (Buxfer's REST `transaction_add` has no memo field) or send it only if a field is confirmed. Bump `buxfer-ts-client` there at the same time.
- **This ETL** maps a Buxfer row tagged `added-by-moneyman-etl` by splitting its description on the first `|`: head → `description`, tail → `notes`. Untagged rows are passed through unchanged. The `added-by-moneyman-etl` tag itself is an ETL marker, not a category, and is not loaded.
- **This repo's `run:rules`** applies Buxfer rules client-side, including `set_description` and `remove_words_from_description`; from this work on it skips those two action types by default and reports them, with `--allow-description-actions` to opt back in. Which rules in Buxfer itself still rewrite descriptions is for the owner to review in Buxfer's UI; the extracted `rules.json` lists them.
- **Cutover**: the day moneyman starts posting to Goaldy directly, the ETL's transaction step stops being run (`--skip transactions`, balances and budgets may continue); with the rules above, an accidental overlap produces matching keys and is harmless.

## 8. Goaldy API dependencies

Specified in `goaldy-app/docs/work/buxfer-etl-api/spec.md`; summarised so this document stands alone:

1. `POST /api/transactions` accepts `{ items, options }` beside the bare array; items may carry `tags: string[]` (paths) and `transfer: { group }`; `options.onExisting.tags` is `keep` (default) or `replace`; `ids` returns the matched row id for skipped items; the transfer report gains `hinted`.
2. `PUT /api/accounts/:id/balance` `{ asOfDate, value, method?: auto|opening|adjustment, source? }` dispatching on basis; a bulk form `PUT /api/accounts/balances`.
3. `source: "buxfer"` is written by this ETL (already accepted by Goaldy's CHECK).

Until these ship, `load` can run against a Goaldy that lacks them only in `--dry-run`. The ETL's Goaldy client types are generated from the target's `/api/openapi.json` at build time (`npm run goaldy:types`), committed, and a mismatch fails `tsc`.

## 8b. Related work in other repositories

- **Goaldy**: `docs/work/buxfer-etl-api/spec.md` (five additive API changes, one schema bump). The owner accepts the bump and will rebuild their real ledger from scratch with this ETL.
- **moneyman (owner's fork)**: stop joining memo into the Buxfer description; bump `buxfer-ts-client` to the version that ships Phase 0. Not part of this repo's plan beyond publishing the package it depends on.

## 9. Phases

- **Phase 0 (this repo, no Goaldy dependency)** — plan: `docs/superpowers/plans/2026-12-06-etl-phase0-extract.md`: `src/apix/` (session, accounts, rules, paging) and the extraction refactor that deletes `scrapeRules.ts` and renames `scrape:rules` → `extract:rules`, `getAllTransactions` paging, the synthetic fixture generator, the `run:rules` description guard, GET-shape types (`BuxferAccount.currency/totalCreditLine`, observed `type` values), snapshot writer, `etl extract`. Mapping functions move to the Phase 1 plan, because they target Goaldy request types generated from the shipped API.
- **Phase 1 (needs Goaldy spec items 1–2)**: `etl load` steps 1–4, `--dry-run`, `--reset`, report.
- **Phase 2**: budgets (step 5).
- Not planned: loading rules.

## 10. Testing

- Mapping and resolution are pure functions tested from a **synthetic fixture snapshot** (`src/test/fixtures/snapshot/`, generated by `scripts/gen-snapshot-fixture.ts` from a seeded PRNG: a few dozen accounts and rows that exercise every type, both transfer kinds, a cross-currency transfer, pending and future rows, a moneyman-joined description, duplicate tag names). No real figure is committed. A masked copy of the owner's real snapshot may be kept locally, gitignored, for manual runs.
- `apix` and public-API clients are tested against recorded responses, never live, in the default `npm test`; the existing live suite stays opt-in as today.
- The Goaldy client is tested against a small in-process fake implementing the handful of routes the ETL calls, with the contract shapes from the generated types.
- One manual end-to-end check per phase against a Goaldy demo instance (`pnpm demo:seed`, served on a port other than 3000), run twice to show the second run is a no-op.

## 11. Left to the builder

- Exact batching size and retry policy against Goaldy (idempotency makes retries safe).
- Where generated Goaldy types live and how `goaldy:types` is wired.
- The masking script's exact rules.
- Whether `etl run` accepts the same flags as both sub-commands (yes, pass-through).
- Credit-card balance sign: settled as pass-through (Buxfer's balances are negative when owed, matching Goaldy's ledger convention). Pending rule: the owner's data holds no pending rows, so the default is kept.
- The `--skip <step>` flag's exact spelling and whether `run` accepts it.

## 12. Open questions carried into implementation

- Cross-currency transfer representation in Buxfer (§6, unverified).
- (Resolved: `tagNames` carry full-path names.)
