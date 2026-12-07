# Buxfer ETL Phase 1 — Mapping and Load Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run etl -- load --snapshot latest` pushes a Buxfer snapshot into a Goaldy instance through its public REST API — accounts, tag tree, transactions with tags and transfer hints, balances per account basis, budgets — idempotently, with a dry-run and a report; `npm run etl -- run` does extract then load.

**Architecture:** Pure mapping functions (`src/etl/map/`) turn a `Snapshot` plus the target's current state into typed Goaldy requests; thin executors (`src/etl/load/`) send them through one `GoaldyClient` behind a `GoaldyApi` interface, so every load test runs against an in-memory fake and the client itself is tested against a fake `fetch`. Goaldy request/response types are generated from the target's `/api/openapi.json` and committed, so a breaking Goaldy change fails `tsc` here.

**Tech Stack:** TypeScript 5 (CommonJS, strict), Node 24 global `fetch`, `openapi-typescript` (dev), date-fns, jest + ts-jest, strip-json-comments 3.x.

**Spec:** `docs/superpowers/specs/2026-12-06-buxfer-goaldy-etl-design.md` (§4 D1–D15, §5.3–§5.5, §7, §7b, §8, §10, §11, §12) and the shipped Goaldy API (`goaldy-app` PR #177; `goaldy-app/docs/work/buxfer-etl-api/spec.md`).

## Global Constraints

- CommonJS output; `strip-json-comments` stays `^3.1.1`; new runtime dependencies: none (Node 24 `fetch`); new dev dependency: `openapi-typescript` only.
- `tsconfig` strictness (`noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`) fails the build; `exclude: ["scripts", "lib"]` stays.
- Default `npm test` is offline: every load test uses `fakeGoaldyApi()`; the client test uses a fake `fetch`; the only live checks are the manual end-to-end runs in Task 11 against a **demo** Goaldy on a port other than 3000, never against `goaldy-app/data/goaldy.db`.
- Goaldy facts the loader relies on (verified on `goaldy-app` main after PR #177): `POST /api/transactions` takes `IngestItem[]` or `{ items, options: { onExisting: { tags: 'keep' | 'replace' } } }`; `IngestItem` is snake_case (`account_id, date, amount, description?, currency?, type?, external_id?, source?, status?, investment_type?, tags?: string[], transfer?: { group }, adjustmentKind?: 'opening' | 'balance'`); `source` must be one of `api, assistant, buxfer, csv, qif, json, xlsx, moneyman, simplefin, ofx`; result `{ created, skipped, toReconcile, errors[], warnings[], created_ids, ids, transfers: { linked, toReview, ambiguous, orphans, placeholdersReplaced, hinted?: { linked, alreadyLinked, unresolved[] } } }`; 201 when anything was created else 200. `PUT /api/accounts/:id/balance` `{ asOfDate, value, method?: 'auto'|'opening'|'adjustment', source?: 'manual'|'scraper'|'agent' }` → `{ basis: 'ledger', method, delta, txId }` | `{ basis: 'valuation', outcome, valuationId }`. `PUT /api/accounts/:id/valuations` takes an array `{ asOfDate, value }[]` → `{ created, updated, unchanged }`. `GET /api/accounts` → `{ data: Account[] }` (`listEnvelope`) with `accountNumber`, `type`, `currency`, `isClosed`; `POST /api/accounts` body is `NewAccount` (`name, type, currency, institution, accountNumber, isClosed, sortOrder`, optional `openingValue/openingDate`) → 201 `Account`; `PATCH /api/accounts/:id` partial; `POST /api/accounts/:id/archive`. `GET /api/tags/tree` → `TagNode[]` (`id, parentId, name, path, depth, …`); `POST /api/tags` `{ name, parentId, color: null, icon: null }` → 201. `GET /api/tags/:id/budget` → `{ status: { generation: { amount, currency, period, … } } | null, … }`; `PUT /api/tags/:id/budget` `{ amount, currency, period, type? }` (no `startDate`). `DELETE /api/data` `{ confirm: 'DELETE' }` wipes financial data only (the `--reset` call; the design named `POST /api/data/reset`, which also wipes settings — the narrower one is right). Bearer token from the deployment's `API_TOKEN` setting; `GET /api/openapi.json` is public.
- Money on the wire is decimal in the account's currency; the ETL passes Buxfer's decimals through unchanged (Goaldy converts to minor units).
- Every refusal/abort prints the Goaldy status and error body; the ETL writes nothing else after a fatal error. Nothing from a real snapshot (names, amounts, descriptions) is ever committed or pasted into a report; `snapshots/`, `config.etl.jsonc`, `report.json` stay gitignored.
- New files prettier-clean; pre-existing files not reformatted. Commit messages end with:
  `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_01UzPU9FP3jttXEXuBdXKwEB`

## Review Focus

1. An account whose Buxfer type is unmapped, or whose resolved Goaldy account has a different currency or type, stops the load **before any write**, naming the account. (Task 4, Task 10)
2. A two-sided Buxfer transfer whose other account is `"skip"` or unresolved loads as a one-sided `transfer` leg with no `transfer.group`. (Task 6)
3. Loading the same snapshot twice: the second run's report shows created 0, every hinted pair `alreadyLinked`, every balance `delta 0` / `unchanged`, budgets unchanged; the number of write calls is the same but nothing changes. (Task 9, Task 11)
4. A Goaldy 4xx/5xx in the middle of the transaction step aborts the run with the status and body; a re-run after the fix is safe because every earlier step was idempotent. (Task 1, Task 9)
5. A ledger account's first load writes exactly one opening row (dated before its earliest transaction) and the second load writes nothing (`delta 0`). (Task 7, Task 11)

---

### Task 1: Goaldy types and client

**Files:**
- Create: `scripts/goaldy-types.ts`, `src/etl/goaldy/openapi.d.ts` (generated, committed), `src/etl/goaldy/client.ts`, `src/etl/goaldy/api.ts`
- Modify: `package.json` (`"goaldy:types": "npx ts-node scripts/goaldy-types.ts"`, devDependency `openapi-typescript`), `.prettierignore` (add `src/etl/goaldy/openapi.d.ts`)
- Test: `src/test/etl/goaldyClient.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // api.ts — the surface the loaders use; the real client and the test fake both implement it
  export type Paths = import("./openapi").paths; export type Schemas = import("./openapi").components["schemas"];
  export interface GoaldyAccount { id: string; name: string; type: string; currency: string; accountNumber: string | null; isClosed: boolean }
  export interface GoaldyTag { id: string; parentId: string | null; name: string; path: string }
  export interface IngestItem { account_id: string; date: string; amount: number; description?: string; currency?: string; type?: string; external_id?: string | null; source?: string; status?: "cleared" | "pending"; investment_type?: "buy" | "sell" | "dividend" | null; tags?: string[]; transfer?: { group: string }; adjustmentKind?: "opening" | "balance" }
  export interface IngestResult { created: number; skipped: number; toReconcile: number; errors: { index: number; message: string }[]; warnings: { index: number; message: string }[]; ids: (string | null)[]; transfers: { linked: number; toReview: number; ambiguous: number; orphans: number; placeholdersReplaced: number; hinted?: { linked: number; alreadyLinked: number; unresolved: { group: string; reason: string }[] } } }
  export type BalanceResult = { basis: "ledger"; method: "opening" | "adjustment"; delta: number; txId: string | null } | { basis: "valuation"; outcome: "created" | "updated" | "unchanged"; valuationId: string };
  export interface GoaldyApi {
    listAccounts(): Promise<GoaldyAccount[]>;                              // GET /api/accounts (unwrap .data), plus GET /api/accounts?archived=1
    createAccount(a: { name: string; type: string; currency: string; institution: string | null; accountNumber: string | null }): Promise<GoaldyAccount>;
    patchAccount(id: string, patch: { accountNumber?: string }): Promise<GoaldyAccount>;
    archiveAccount(id: string): Promise<void>;
    tagTree(): Promise<GoaldyTag[]>;
    createTag(t: { name: string; parentId: string | null }): Promise<GoaldyTag>;
    ingest(items: IngestItem[], options: { onExisting: { tags: "keep" | "replace" } }): Promise<IngestResult>;
    putBalance(accountId: string, obs: { asOfDate: string; value: number; method: "auto"; source: "scraper" }): Promise<BalanceResult>;
    putValuations(accountId: string, rows: { asOfDate: string; value: number }[]): Promise<{ created: number; updated: number; unchanged: number }>;
    getBudget(tagId: string): Promise<{ amount: number; currency: string; period: string } | null>;
    putBudget(tagId: string, b: { amount: number; currency: string; period: string; type: "expense" }): Promise<void>;
    deleteFinancialData(): Promise<void>;                                 // DELETE /api/data { confirm: "DELETE" }
  }
  // client.ts
  export class GoaldyHttpError extends Error { constructor(public method: string, public path: string, public status: number, public body: unknown) }
  export class GoaldyClient implements GoaldyApi { constructor(baseUrl: string, token: string, fetchImpl: typeof fetch = fetch) }
  ```
  The hand-written `GoaldyApi` shapes are declared `satisfies`/assigned against the generated `Schemas` types where they exist (`IngestItem`, `BatchResult`, `BalanceObservationResult`, `Account`, `Tag`), so a Goaldy change that renames or removes a field fails `tsc`. `scripts/goaldy-types.ts <baseUrl>` fetches `<baseUrl>/api/openapi.json`, runs `openapi-typescript` and writes `src/etl/goaldy/openapi.d.ts` with a header comment naming the source and date. Non-2xx → `GoaldyHttpError` with the parsed body; network failure propagates.

- [ ] **Step 1: Write the failing tests** (fake `fetch` recording calls, answering from a script):
  ```ts
  it("sends the bearer token and JSON body, and unwraps list envelopes", …)   // listAccounts → GET /api/accounts, Authorization: Bearer t, returns data[]
  it("posts ingest with the options envelope and returns the result as-is", …)
  it("turns a non-2xx into GoaldyHttpError carrying method, path, status and body", …)  // 409 { error: "already-on-ledger" }
  it("deleteFinancialData sends { confirm: 'DELETE' }", …)
  ```
- [ ] **Step 2: Run to verify failure** — `npx jest src/test/etl/goaldyClient.test.ts` — Expected: FAIL, module not found
- [ ] **Step 3: Generate the types once** against a demo Goaldy: in `/home/tnisan/projects/goaldy-app`, `pnpm demo:seed` then `GOALDY_LOCAL_DB_PATH=./data/demo/goaldy.db PORT=3100 pnpm dev` (background), `npm run goaldy:types -- http://localhost:3100`, stop the server. Commit the generated file.
- [ ] **Step 4: Implement `api.ts`, `client.ts`**; `npm run build`
- [ ] **Step 5: Run to verify pass** → **Step 6: Commit** — `feat(etl): typed Goaldy client generated from the target's OpenAPI document`

### Task 2: Type honesty and the fixture's adjustment rows

**Files:**
- Modify: `src/interface.ts` (`BuxferTransaction.status: "cleared" | "pending" | "reconciled"`, `accountId?: number`, `accountName?`; `BuxferTag.relativeName?: string`), `src/client/transactionUtils.ts` (`transactionHash` tolerates a missing `accountId`), `src/etl/fixture/genSnapshotFixture.ts`, `src/test/fixtures/snapshot/*` (regenerated)
- Test: `src/test/transactionUtils.test.ts`, `src/test/etl/fixture.test.ts`

**Interfaces:**
- Produces: the fixture's `Opening balance`, `Balance adjustment` and `Equity Appraisal` rows are **one-sided `transfer` rows** (`type: "transfer"`, only `toAccount` for an increase or only `fromAccount` for a decrease, no `accountId`), as the real GET API returns them; one `status: "reconciled"` row exists; `BuxferTag` fixtures carry `relativeName`.

- [ ] **Step 1: Write the failing tests** — `fixture.test.ts`: every row described `Balance adjustment`/`Opening balance`/`Equity Appraisal` has `type "transfer"` and exactly one of `fromAccount`/`toAccount`; at least one row has `status "reconciled"`. `transactionUtils.test.ts`: `transactionHash` of a row without `accountId` equals the hash with `accountId: undefined` and does not throw.
- [ ] **Step 2: Run to verify failure** → **Step 3: Edit the types, the generator; `npm run fixture:snapshot`** → **Step 4: `npm run build && npm test`** (the `tsc` change may surface call sites that assumed `accountId` present — fix them minimally)
- [ ] **Step 5: Commit** — `fix(types): GET-shape honesty (reconciled, optional accountId, relativeName); fixture adjusters are one-sided transfers`

### Task 3: ETL config and the `load`/`run` commands' arguments

**Files:**
- Create: `src/etl/config.ts`
- Modify: `src/etl/args.ts`, `src/test/etl/args.test.ts`
- Test: `src/test/etl/config.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface EtlConfig { goaldy: { baseUrl: string; tokenEnv: string }; load: { tags: "keep" | "replace" }; accounts: Record<string, { goaldyAccountId: string } | "skip"> }
  export function loadEtlConfig(path = path.resolve(process.cwd(), "config.etl.jsonc")): EtlConfig   // strip-json-comments; defaults: load.tags "replace", accounts {}; missing goaldy.baseUrl or tokenEnv → Error naming the key
  export type EtlArgs = { command: "extract"; from?: string; out: string } | { command: "load"; snapshot: string; tags?: "keep" | "replace"; dryRun: boolean; reset: boolean; skip: Set<"transactions" | "balances" | "budgets">; out: string } | { command: "run"; from?: string; out: string; tags?: …; dryRun: boolean; reset: boolean; skip: … }
  // flags: --snapshot <dir|latest> (required for load), --tags keep|replace, --dry-run, --reset, --skip <step> (repeatable), --out <dir>
  ```
- [ ] **Step 1: Write the failing tests** — config: a full file parses; defaults applied; missing `goaldy.baseUrl` → error naming it; an account override `"skip"` and `{ goaldyAccountId }` both parse; an unknown shape → error. args: `load --snapshot latest --tags keep --dry-run --reset --skip budgets --skip balances` parses; `load` without `--snapshot` → `UsageError`; `--tags bogus` → `UsageError`; `--skip bogus` → `UsageError`; `run --from 2024-01-01 --dry-run` parses.
- [ ] **Step 2 → 5** as usual; commit — `feat(etl): config.etl.jsonc loader and load/run arguments`

### Task 4: Account mapping and resolution plan

**Files:**
- Create: `src/etl/map/accounts.ts`
- Test: `src/test/etl/map/accounts.test.ts` (reads `src/test/fixtures/snapshot`)

**Interfaces:**
- Produces:
  ```ts
  export const ACCOUNT_TYPE_MAP: Record<string, string> = { Checking: "checking", Savings: "savings", "Credit card": "credit", Investment: "investment", Loan: "loan", House: "real_estate", Pension: "retirement" };
  export function extractAccountNumber(name: string): string | null;        // /^(\d{4,})/ → the digits as a string
  export function moneymanJoinSplit(description: string): { description: string; notes: string | null }; // split on the first " | " (used by Task 6)
  export type AccountAction =
    | { kind: "matched-by-number" | "matched-by-name"; buxferId: string; goaldyId: string; patchNumber?: string }
    | { kind: "create"; buxferId: string; account: { name: string; type: string; currency: string; institution: string | null; accountNumber: string | null }; archived: boolean }
    | { kind: "skip"; buxferId: string }
    | { kind: "refuse"; buxferId: string; reason: string };
  export function planAccounts(snapshot: SnapshotAccount[], goaldy: GoaldyAccount[], overrides: EtlConfig["accounts"]): AccountAction[];
  export function accountMapOf(actions: AccountAction[], created: Map<string, string>): Map<string, string>;  // buxferId → goaldyId after execution
  ```
  Rules (§5.3 step 1, D7, D8): override first (`goaldyAccountId` → matched, `"skip"` → skip); then number equality with a Goaldy `accountNumber`; then exact case-insensitive name; else create (type from `ACCOUNT_TYPE_MAP[details.typeName]`, `institution = details.bank?.name ?? bank`, `accountNumber`, `archived = details.status !== "active"`). Refusals: `details` null or type unmapped → `unmapped type <typeName>`; two snapshot accounts extracting the same number → both refused `duplicate account number <n>`; matched account with different `currency` → refused; matched account whose `type` ≠ mapped type → refused. A name match whose Goaldy `accountNumber` is null and whose Buxfer name yields a number → `patchNumber`.

- [ ] **Step 1: Write the failing tests** (table-driven over the fixture's 7 accounts against hand-written Goaldy lists): empty Goaldy → 7 creates, the closed Pension `archived: true`, numbers extracted for 5, `null` for 2; a Goaldy list with one account numbered `"4821"` → `matched-by-number`; one named `maple street flat` (case differs) with no number → `matched-by-name` with no `patchNumber` (name has no digits) and another by name with a number → `patchNumber`; override `skip` and `goaldyAccountId`; the four refusal cases each name the account; `accountMapOf` composes matched and created ids.
- [ ] **Step 2 → 5**; commit — `feat(etl): account type map, number extraction and resolution plan`

### Task 5: Tag paths

**Files:**
- Create: `src/etl/map/tags.ts`
- Test: `src/test/etl/map/tags.test.ts`

**Interfaces:**
- Produces: `export function tagPaths(tags: BuxferTag[]): { byId: Map<string, string>; byName: Map<string, string[]> }` — path = names from root to tag joined with `" / "` (`parentId` `"-1"` or `-1` or `null` = root); `byName` lists every path for a name (duplicate names → several). `export function pathsForTagNames(names: string[], paths: ReturnType<typeof tagPaths>): { paths: string[]; ambiguous: string[] }` — a name with exactly one path resolves; several → ambiguous (row loads untagged, reported); the marker tag `added-by-moneyman-etl` is dropped. `export function planTagTree(buxfer: BuxferTag[], goaldy: GoaldyTag[]): { name: string; parentPath: string | null }[]` — the tags to create, parents first, skipping paths Goaldy already has (case-insensitive).

- [ ] **Step 1: Write the failing tests** on the fixture tags: the 3-level path; two `Fees` leaves → `byName.get("Fees")` has 2 paths and `pathsForTagNames(["Fees"])` reports ambiguous; `added-by-moneyman-etl` dropped; `planTagTree` against an empty Goaldy returns parents before children; against a Goaldy already holding `Living / Food` returns only the missing ones.
- [ ] **Step 2 → 5**; commit — `feat(etl): tag paths and tag-tree plan`

### Task 6: Transaction mapping

**Files:**
- Create: `src/etl/map/transactions.ts`
- Test: `src/test/etl/map/transactions.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface MappedTransactions { batches: IngestItem[][]; withheld: { buxferId: string; accountId: string | null; reason: string; signedAmount: number }[]; observations: Map<string, { date: string; signedAmount: number }[]>; untaggedAmbiguous: number }
  export function mapTransactions(snapshot: Snapshot, accountMap: Map<string, string>, goaldyTypeOf: Map<string, string>, tags: ReturnType<typeof tagPaths>, opts: { batchSize: number }): MappedTransactions;
  ```
  Rules (§7, §7b, D4, D14, D15): keep `status` `cleared`|`reconciled` and `!isFutureDated`; drop `amount === 0` (withheld `zero amount`); type table — `expense` → `expense` −, `income` → `income` +, `refund` → type omitted +, `investment purchase` → `investment`/`buy` −, `investment sale` → `investment`/`sell` +, `dividend` → `investment`/`dividend` +, anything else → withheld `unmapped type <t>`; `currency` = the account's snapshot currency; `external_id` = Buxfer id as string; `source: "buxfer"`; `status: "cleared"`; `tags` from `pathsForTagNames` (ambiguous → none, counted); the moneyman split (`added-by-moneyman-etl` tagged → `moneymanJoinSplit`, head → description, tail → `notes`). Transfers: two-sided with both accounts mapped → two items typed `transfer`, `−` in `fromAccount`'s account and `+` in `toAccount`'s, same `external_id`, `transfer: { group: "buxfer:<id>" }`; two-sided with one side unmapped/skipped → one item in the mapped account, typed `transfer`, no hint; two-sided across different currencies → withheld `cross-currency transfer`; one-sided → one item (`−` if only `fromAccount`, `+` if only `toAccount`) typed `transfer`. In an account whose Goaldy type is `real_estate`, `retirement` or `loan`, every one-sided transfer is an **observation** (into `observations`), not an item (D15). In a ledger-type account, a one-sided transfer described exactly `Opening balance` → `adjustmentKind: "opening"`, exactly `Balance adjustment` → `adjustmentKind: "balance"`. A row whose account is unmapped → withheld `account not loaded`. Items are sorted by date ascending and batched at `batchSize` with both legs of a group in the same batch (never split a group).

- [ ] **Step 1: Write the failing tests** on the fixture (account map: all 7 mapped, then variants): counts per type; signs; the two-sided pair shares a group and `external_id`; the mirrored one-sided pair has no hint; the ILS↔USD transfer is withheld; the pending and future rows are withheld; the zero-amount row withheld; the `sharedBill` row withheld as unmapped; the Pension/House/Loan one-sided rows become observations and no items; the Checking `Opening balance`/`Balance adjustment` rows carry `adjustmentKind`; the moneyman row is split into description + notes and loses the marker tag; the `Fees` row loads untagged and `untaggedAmbiguous` is 1; with the Savings account skipped the checking→savings transfer becomes one unhinted leg (Review Focus 2); batching at 5 never splits a group.
- [ ] **Step 2 → 5**; commit — `feat(etl): transaction mapping — types, signs, transfers, adjusters, observations, moneyman split`

### Task 7: Balance figures

**Files:**
- Create: `src/etl/map/balances.ts`
- Test: `src/test/etl/map/balances.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function valuationSeries(balanceNow: number, rows: { date: string; signedAmount: number }[], pulledAtDate: string): { asOfDate: string; value: number }[];
  // walk backwards: value after the last row on day d = balanceNow − Σ signed(rows dated after d); one point per day (end-of-day), ascending; plus { pulledAtDate, balanceNow } when not already the last date
  export function ledgerFigure(balanceNow: number, withheldSigned: number[]): number;   // balanceNow − Σ withheld (D9/§5.3 step 4 "balance as of the loaded set")
  export function balancePlan(snapshot: Snapshot, accountMap, goaldyTypeOf, mapped: MappedTransactions): { valuations: { goaldyId: string; rows: {asOfDate; value}[] }[]; balances: { goaldyId: string; asOfDate: string; value: number; buxferBalance: number; withheldSum: number }[] }
  ```
  Valued accounts of type `real_estate`, `retirement`, `loan` → `valuations` from `observations` + the two-sided legs that touched them (their signed amounts are rows too); everything else (incl. `investment`) → `balances` via the balance route, dated the snapshot day, `value = ledgerFigure(...)`. Credit-card and loan signs pass through as Buxfer reports them (§11: verify in Task 11).

- [ ] **Step 1: Write the failing tests** — a hand-built series of 4 rows across 3 days reconstructs the expected end-of-day values and appends the pulledAt point; two rows on one day collapse to one point; `ledgerFigure(100, [10, -5])` = 95; `balancePlan` on the fixture puts Pension/House/Loan under `valuations` with ≥ 1 point each and the other four under `balances` with the right `withheldSum` for Checking (its pending/future/zero rows).
- [ ] **Step 2 → 5**; commit — `feat(etl): valuation series for valued accounts and balance-as-of-loaded-set for the rest`

### Task 8: Budget mapping

**Files:**
- Create: `src/etl/map/budgets.ts`
- Test: `src/test/etl/map/budgets.test.ts`

**Interfaces:**
- Produces: `export function mapBudgets(budgets: BuxferBudget[], tags: ReturnType<typeof tagPaths>, goaldyTags: GoaldyTag[], goaldyLeafPaths: Set<string>, defaultCurrency: string): { set: { tagId: string; amount: number; currency: string; period: string }[]; skipped: { buxferId: string; reason: string }[] }` — `tags` must name exactly one Buxfer tag whose path is a Goaldy **leaf** (`not a leaf` / `several tags` / `unknown tag` reasons); `limit` → `Number(limit)`; `period` map `1 month`→`monthly`, `1 week`→`weekly`, `2 weeks`→`biweekly`, `3 months`→`quarterly`, `1 year`→`annually`, else `unsupported period <p>`; `monthly` is also accepted as-is.
- [ ] **Step 1: Write the failing tests** on the fixture's two budgets (leaf → set; parent → skipped `not a leaf`) plus literals for each period and reason.
- [ ] **Step 2 → 5**; commit — `feat(etl): budget mapping onto leaf-tag generations`

### Task 9: Load executors, report and the in-memory fake

**Files:**
- Create: `src/etl/load/resolveAccounts.ts`, `src/etl/load/loadTags.ts`, `src/etl/load/loadTransactions.ts`, `src/etl/load/loadBalances.ts`, `src/etl/load/loadBudgets.ts`, `src/etl/load/report.ts`, `src/test/etl/fakeGoaldyApi.ts`
- Test: `src/test/etl/load/*.test.ts` (one per executor)

**Interfaces:**
- Consumes: `GoaldyApi` (Task 1), the map functions (Tasks 4–8).
- Produces:
  ```ts
  export interface LoadReport { accounts: { matchedByNumber: number; matchedByName: number; created: number; skipped: number; refused: { buxferId: string; reason: string }[] }; tags: { created: number }; transactions: { created: number; skipped: number; errors: { index: number; message: string }[]; warnings: number; toReconcile: number; withheld: Record<string, number> /* by reason */; untaggedAmbiguous: number }; transfers: { hintedLinked: number; alreadyLinked: number; unresolved: { group: string; reason: string }[]; matcherToReview: number }; balances: { goaldyId: string; basis: "ledger" | "valuation"; outcome: string; delta?: number; buxferBalance: number; withheldSum: number }[]; valuations: { goaldyId: string; created: number; updated: number; unchanged: number }[]; budgets: { set: number; unchanged: number; skipped: { buxferId: string; reason: string }[] } }
  export async function executeAccountPlan(api: GoaldyApi, actions: AccountAction[]): Promise<{ map: Map<string, string>; report: LoadReport["accounts"] }>   // throws RefusalError before any write when any action is "refuse"
  export async function loadTags(api, plan): Promise<{ created: number; tree: GoaldyTag[] }>
  export async function loadTransactions(api, batches, tagsMode): Promise<LoadReport["transactions"] & { transfers: LoadReport["transfers"] }>  // sequential batches; a GoaldyHttpError aborts (Review Focus 4)
  export async function loadBalances(api, plan): Promise<{ balances; valuations }>   // valuations chunked at 500
  export async function loadBudgets(api, mapped): Promise<LoadReport["budgets"]>    // getBudget first; put only when amount/currency/period differ
  export function renderReport(r: LoadReport): string;  export function writeReport(dir: string, r: LoadReport): Promise<void>  // report.json beside the snapshot
  // fakeGoaldyApi(): GoaldyApi & { state: { accounts, tags, transactions (keyed by natural key), pairs, valuations, budgets }, calls: { method: string; args: unknown[] }[] } — in-memory, with Goaldy's documented semantics: ingest dedups by (account, date, amount, currency, lower(trim(description))) and reports ids/hinted; putBalance returns delta 0 when the ledger sum already equals value; putValuations reports unchanged for identical rows
  ```
- [ ] **Step 1: Write the failing tests** — resolve: refusal aborts before any `createAccount` call (Review Focus 1); creates, patches the number on a name match, archives; tags: parents created first, second run creates 0; transactions: a hinted pair links on run 1 and reports `alreadyLinked` on run 2 (Review Focus 3); a fake 500 on batch 2 throws `GoaldyHttpError` after batch 1 was written and a re-run reports batch 1 as skipped (Review Focus 4); balances: a ledger account gets `opening` on run 1 and `delta 0` on run 2 (Review Focus 5), a valued account `created` then `unchanged`; budgets: set once, unchanged on replay, skipped reasons carried; `renderReport` prints every section with counts.
- [ ] **Step 2 → 5**; commit — `feat(etl): load executors, report and in-memory Goaldy fake`

### Task 10: Load orchestrator, dry-run, reset, CLI, docs

**Files:**
- Create: `src/etl/load/load.ts`
- Modify: `src/etl/cli.ts`, `src/index.ts` (export `loadSnapshot`, `LoadReport`, `GoaldyClient`), `README.md` (ETL section: `load`, `run`, `config.etl.jsonc` example, dry-run, reset, report), `CLAUDE.md` (commands, architecture: `src/etl/map`, `src/etl/load`, `src/etl/goaldy`, the goaldy:types rule), `docs/superpowers/specs/2026-12-06-buxfer-goaldy-etl-design.md` (`../goaldy` → `../goaldy-app`; `goaldy/docs/work/…` → `goaldy-app/docs/work/…`; `--reset` → `DELETE /api/data`)
- Test: `src/test/etl/load/load.test.ts`, `src/test/index.test.ts`

**Interfaces:**
- Produces: `export async function loadSnapshot(api: GoaldyApi, snapshot: Snapshot, config: EtlConfig, opts: { dryRun: boolean; reset: boolean; tags: "keep" | "replace"; skip: Set<…>; log: (line: string) => void }): Promise<LoadReport>` — order: (reset) → resolve accounts (refusals abort) → tag tree → transactions (unless skipped) → balances (unless skipped) → budgets (unless skipped) → report. `dryRun` performs only the reads (`listAccounts`, `tagTree`, `getBudget`) and prints the resolution table and planned counts plus, per ledger account, Buxfer balance / loaded sum / withheld sum (§5.3 step 4). `cli.ts`: `load` reads config, builds `GoaldyClient(baseUrl, process.env[tokenEnv])` (missing token → exit 1 naming the env var), `readSnapshot(resolveSnapshotDir(out, snapshot))`, runs, prints `renderReport`, writes `report.json`, exit 1 on `RefusalError`/`GoaldyHttpError` with the message; `run` = extract then load on the new snapshot.
- [ ] **Step 1: Write the failing tests** — orchestrator order via the fake's `calls` (and that `dryRun` makes no write call); `skip` honoured; `reset` calls `deleteFinancialData` first; `index.test.ts` asserts the new exports.
- [ ] **Step 2 → 5**; `npm run build && npm test`; commit — `feat(etl): load and run commands with dry-run, reset and report`

### Task 11: End-to-end against a demo Goaldy, twice

**Files:**
- Modify: `docs/superpowers/specs/2026-12-06-buxfer-goaldy-etl-design.md` §11/§12 (record what the run settled: credit-card sign, Buxfer balance vs pending), `CLAUDE.md` if a caveat emerges
- No code unless the run finds a defect — then fix it test-first here.

- [ ] **Step 1:** In `goaldy-app`: `pnpm demo:seed --force`, start `GOALDY_LOCAL_DB_PATH=./data/demo/goaldy.db PORT=3100 pnpm dev`; obtain the demo's bearer token (`API_TOKEN` env or the token the first boot logged; `POST /api/token/rotate` if needed); write a local `config.etl.jsonc` pointing at `http://localhost:3100`.
- [ ] **Step 2:** `npm run etl -- load --snapshot latest --dry-run` against the owner's real snapshot — read the resolution table and the per-account balance figures; decide the credit-card sign rule and whether Buxfer's balance excludes pending rows (§5.3 step 4) and encode the answer in `map/balances.ts` with a test if it differs from the default.
- [ ] **Step 3:** `npm run etl -- load --snapshot latest --reset` then the same without `--reset`: the second report must show created 0, all hinted `alreadyLinked`, all balances `delta 0`/`unchanged`, budgets unchanged (Review Focus 3, 5). Record counts (no names/amounts) in the design doc §12.
- [ ] **Step 4:** Stop the server. Commit any fixes and the doc updates — `docs(etl): record the end-to-end results and settled sign/pending rules`

### Task 12: Version and exports

**Files:**
- Modify: `package.json` (`1.4.0`), `README.md` (Change Log: `1.4.0 ETL load into Goaldy: accounts, tags, transactions with hints, balances, budgets; dry-run and report`), `src/index.ts` (final export check)
- [ ] `npm run build && npm test && npx prettier --check src/etl src/test/etl scripts`; commit — `chore: 1.4.0 — ETL load`
