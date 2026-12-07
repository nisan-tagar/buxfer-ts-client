# Buxfer ETL Phase 0 — Extraction Stack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run etl -- extract` writes a complete, dated snapshot of a Buxfer account (accounts with types, tags, every transaction, rules, budgets) to `snapshots/<timestamp>/`, with the HTML rules scraper replaced by Buxfer's internal JSON API.

**Architecture:** Two Buxfer sources behind one orchestrator. `src/client/` is the public REST API (gains full-history paging); `src/apix/` is the internal JSON API the web UI uses (session login, accounts with types, rules), read-only and isolated. `src/etl/extract.ts` merges both into a `Snapshot` that `src/etl/snapshot.ts` writes atomically. Mapping and loading into Goaldy are Phase 1 (separate plan).

**Tech Stack:** TypeScript 5 (CommonJS, strict), axios, date-fns, jest + ts-jest, ts-node, strip-json-comments 3.x, prettier.

**Spec:** `docs/superpowers/specs/2026-12-06-buxfer-goaldy-etl-design.md` (D10, D13, D14 `run:rules` clause, §5.1, §5.2, §6, §10)

## Global Constraints

- CommonJS output (`module: commonjs`); `strip-json-comments` stays `^3.1.1`; no ESM-only dependency.
- `tsconfig` strictness: `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns` all fail the build.
- No HTML parsing anywhere; `jsdom` and `@types/jsdom` are removed. The word "scraper"/"scrape" does not appear in code, scripts, README or CLAUDE.md after Task 5 (two exceptions, kept for compatibility with existing user setups: the gitignored output file name `.scrapedrules.json`, and reading the old config key `scraper.outputFile` as a fallback for the new `rules.outputFile`).
- `apix` is read-only: only `POST /apix/session` and `GET`s. One session login per extract run.
- Credentials come from `BUXFER_EMAIL` / `BUXFER_PASSWORD` (`.env`); nothing secret is written to a snapshot, a fixture or a test.
- Buxfer public API: 100 transactions per page, `page=N`, `numTransactions` is a **string** and must be coerced with `Number()`.
- `snapshots/` and `config.etl.jsonc` are gitignored. Snapshot directories are named by `pulledAt` with `:` replaced by `-`.
- Default `npm test` never touches the network; `buxferApiClient.test.ts` stays the only live suite and stays opt-in as today.
- New files are prettier-clean (`npx prettier --check <file>`); do not reformat pre-existing files.
- Every commit message ends with these two lines:
  `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_01UzPU9FP3jttXEXuBdXKwEB`

## Review Focus

1. Wrong Buxfer password: `/apix/session` answers HTTP 200 with `{ error: { message } }`, not a 4xx; the run must stop with that message, never continue with an empty cookie. (Task 1)
2. `numTotalItems` / `numTransactions` arrive as strings; a `<` comparison on them must not compare lexically. (Tasks 2, 6)
3. An account present in the public API but absent from `apix` (or vice versa): extract continues, the account gets `details: null`, and the run's summary names it. (Task 8)
4. A transaction lands in Buxfer mid-pull: page totals disagree; one re-pull, then a failure naming both counts, never a silent partial archive. (Task 6)
5. `--from 2026-13-01` or `--from yesterday`: refused before any network call, naming the flag. (Task 9)

---

### Task 1: `apix` session login

**Files:**
- Create: `src/apix/http.ts`, `src/apix/session.ts`
- Test: `src/test/apix/session.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/apix/http.ts
  export interface ApixResponse<T = unknown> { status: number; headers: Record<string, unknown>; data: T }
  export interface ApixHttp {
    get<T = unknown>(url: string, config: { headers: Record<string, string> }): Promise<ApixResponse<T>>;
    post<T = unknown>(url: string, body: unknown, config: { headers: Record<string, string> }): Promise<ApixResponse<T>>;
  }
  export const APIX_BASE_URL = "https://www.buxfer.com";
  export const APIX_USER_AGENT: string; // the Chrome UA string used by the old scraper
  export function axiosApixHttp(): ApixHttp; // axios with maxRedirects: 0, validateStatus: () => true
  // src/apix/session.ts
  export interface WebSession { cookie: string }
  export class ApixLoginError extends Error {}
  export function loginWebSession(email: string, password: string, http: ApixHttp): Promise<WebSession>;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
// src/test/apix/session.test.ts
import { loginWebSession, ApixLoginError } from "../../apix/session";
import { fakeHttp } from "./fakeHttp"; // see Step 3

it("posts email and password as JSON and returns the session cookies", async () => {
  const http = fakeHttp({ post: { status: 200, headers: { "set-cookie": ["PHPSESSID=abc; Path=/", "deviceId=d1; Secure"] }, data: { id: 1 } } });
  const session = await loginWebSession("me@x.com", "pw", http);
  expect(http.calls.post[0]).toMatchObject({ url: "https://www.buxfer.com/apix/session", body: { email: "me@x.com", password: "pw" } });
  expect(http.calls.post[0].config.headers["content-type"]).toBe("application/json");
  expect(session.cookie).toBe("PHPSESSID=abc; deviceId=d1");
});

it("fails with Buxfer's message when the 200 body carries an error", async () => {
  const http = fakeHttp({ post: { status: 200, headers: {}, data: { error: { message: "Invalid email or password" } } } });
  await expect(loginWebSession("me@x.com", "bad", http)).rejects.toThrow(ApixLoginError);
  await expect(loginWebSession("me@x.com", "bad", http)).rejects.toThrow("Invalid email or password");
});

it("fails when no session cookie is set even without an error body", async () => {
  const http = fakeHttp({ post: { status: 200, headers: {}, data: {} } });
  await expect(loginWebSession("me@x.com", "pw", http)).rejects.toThrow(ApixLoginError);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/test/apix/session.test.ts`
Expected: FAIL, `Cannot find module '../../apix/session'`

- [ ] **Step 3: Create the test fake `src/test/apix/fakeHttp.ts`**

`fakeHttp(script: { get?: ApixResponse | ApixResponse[]; post?: ApixResponse | ApixResponse[] })` returns an `ApixHttp` that records every call in `calls.get` / `calls.post` (`{ url, body?, config }`) and answers from the script in order (an array is consumed one response per call; a single response answers every call). Also create `src/test/fixtures/load.ts` with `fixtureData(rel: string): any` (parsed JSON of `src/test/fixtures/<rel>`) and `fixtureResponse(rel: string): ApixResponse` (`{ status: 200, headers: {}, data: fixtureData(rel) }`). Shared by Tasks 1, 3, 4.

- [ ] **Step 4: Implement `src/apix/http.ts` and `loginWebSession` in `src/apix/session.ts`**

Cookie string = each `set-cookie` value up to its first `;`, joined by `"; "`. Throw `ApixLoginError(data.error.message ?? "Buxfer web login failed")` when `data.error` is present, and `ApixLoginError("Buxfer web login returned no session cookie")` when the cookie string is empty.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx jest src/test/apix/session.test.ts` — Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add src/apix/http.ts src/apix/session.ts src/test/apix/
git commit -m "feat(apix): session login against Buxfer's internal JSON API"
```

### Task 2: `apix` paging

**Files:**
- Create: `src/apix/paging.ts`
- Test: `src/test/apix/paging.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ApixPage<T> { items: T[]; numTotalItems: number | string; listSize?: number | string; navStart?: number | string }
  export function fetchAllItems<T>(fetchPage: (navStart: number) => Promise<ApixPage<T>>): Promise<T[]>;
  ```
  First call `navStart = 1`; next `navStart += page.items.length`; stop when collected ≥ `Number(numTotalItems)` or a page returns no items.

- [ ] **Step 1: Write the failing tests**

```ts
it("walks pages by navStart until numTotalItems is reached, coercing the string total", async () => {
  const pages = { 1: { items: [1, 2], numTotalItems: "5" }, 3: { items: [3, 4], numTotalItems: "5" }, 5: { items: [5], numTotalItems: "5" } };
  const seen: number[] = [];
  const all = await fetchAllItems(async (n) => { seen.push(n); return pages[n as 1 | 3 | 5]; });
  expect(all).toEqual([1, 2, 3, 4, 5]);
  expect(seen).toEqual([1, 3, 5]);
});

it("stops on an empty page even when the total claims more", async () => {
  const all = await fetchAllItems(async (n) => (n === 1 ? { items: [1], numTotalItems: "10" } : { items: [], numTotalItems: "10" }));
  expect(all).toEqual([1]);
});

it("does not compare the total lexically", async () => {
  // "100" < "20" lexically; 100 items must still be fetched
  const page = (n: number) => ({ items: Array.from({ length: 10 }, (_, i) => n + i), numTotalItems: "100" });
  const all = await fetchAllItems(async (n) => page(n));
  expect(all).toHaveLength(100);
});
```

- [ ] **Step 2: Run to verify failure** — `npx jest src/test/apix/paging.test.ts` — Expected: FAIL, module not found
- [ ] **Step 3: Implement `fetchAllItems` in `src/apix/paging.ts`**
- [ ] **Step 4: Run to verify pass** — Expected: PASS (3 tests)
- [ ] **Step 5: Commit** — `git add src/apix/paging.ts src/test/apix/paging.test.ts && git commit -m "feat(apix): navStart paging helper"`

### Task 3: `apix` accounts (types)

**Files:**
- Create: `src/apix/accounts.ts`, `src/test/fixtures/apix/accounts.json`
- Test: `src/test/apix/accounts.test.ts`

**Interfaces:**
- Consumes: `WebSession`, `ApixHttp` (Task 1), `fetchAllItems` (Task 2)
- Produces:
  ```ts
  export interface BuxferAccountDetails {
    id: number; type: number; typeName: string; sectionName: string; status: string;
    currency: string | null; bank: { id: number; name: string } | null;
  }
  export function fetchAccountDetails(session: WebSession, http: ApixHttp): Promise<BuxferAccountDetails[]>;
  ```
  Request: `GET https://www.buxfer.com/apix/accounts?navStart=<n>` with headers `{ cookie: session.cookie, accept: "application/json", "user-agent": APIX_USER_AGENT }`. Only the listed fields are kept.

- [ ] **Step 1: Write the fixture** `src/test/fixtures/apix/accounts.json`: a synthetic `{ items: [...], numTotalItems: 3, listSize: 3, navStart: 1 }` with three items shaped like the real response (keys `id, name, bank:{id,name,canSync}, balance, balanceInDefaultCurrency, currency, type, typeName, sectionName, status, totalCreditLine, lastSynced, syncId, isInvestmentType, hasTransactions`): a Checking (`type 0`, `currency null`), a Credit card (`type 2`), a Pension (`type 21`, `currency "USD"`, `status "closed"`). Invented names and numbers only.

- [ ] **Step 2: Write the failing tests**

```ts
it("returns one details record per account with only the fields the ETL keeps", async () => {
  const http = fakeHttp({ get: fixtureResponse("apix/accounts.json") });
  const details = await fetchAccountDetails({ cookie: "PHPSESSID=x" }, http);
  expect(http.calls.get[0].url).toBe("https://www.buxfer.com/apix/accounts?navStart=1");
  expect(http.calls.get[0].config.headers.cookie).toBe("PHPSESSID=x");
  expect(details).toHaveLength(3);
  expect(details[2]).toEqual({ id: 3003, type: 21, typeName: "Pension", sectionName: "Pension", status: "closed", currency: "USD", bank: { id: 1, name: "Other" } });
  expect(Object.keys(details[0])).not.toContain("balance");
});
```

- [ ] **Step 3: Run to verify failure** — Expected: FAIL, module not found
- [ ] **Step 4: Implement `fetchAccountDetails` in `src/apix/accounts.ts`** (compose `fetchAllItems` over `http.get`; `bank` is `null` when absent)
- [ ] **Step 5: Run to verify pass**
- [ ] **Step 6: Commit** — `git commit -m "feat(apix): account details with Buxfer account types"`

### Task 4: `apix` rules → `BuxferRule`

**Files:**
- Create: `src/apix/rules.ts`, `src/test/fixtures/apix/rules.json`
- Modify: `src/interface.ts` (`BuxferRule`)
- Test: `src/test/apix/rules.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // interface.ts
  export interface BuxferRule { id: string; filters: RuleFilter[]; actions: RuleAction[]; unmapped?: { filters: unknown[]; actions: unknown[] } }
  // apix/rules.ts
  export interface ApixRule { id: number; data: { filters: ApixRuleFilter[]; actions: ApixRuleAction[] } }
  export interface ApixRuleFilter { filter: string; matchType: string; value: unknown; valueForDisplay?: string }
  export interface ApixRuleAction { action: string; value: unknown; valueForDisplay?: string }
  export function mapApixRule(raw: ApixRule): BuxferRule;
  export function fetchRules(session: WebSession, http: ApixHttp): Promise<BuxferRule[]>;   // GET /apix/rules?navStart=n
  export function extractRules(): Promise<BuxferRule[]>;  // reads BUXFER_EMAIL/BUXFER_PASSWORD, logs in, fetches; the public entry point
  ```
  Filter table (`"<filter>:<matchType>"` → field, operator, which text to use):
  `description:phrase` → `description/contains_phrase/value`; `description:contains_text` → `description/contains/value`; `account:equal` → `account/equals/valueForDisplay`; `transaction_type:equal` → `type/equals/valueForDisplay`; `amount:equal|lt|gt|lte|gte` → `amount/<same>/String(value)`; `date:equal|lt|gt` → `date/<equals|lt|gt>/String(value)`.
  Action table: `tag_add` (value: array of `{ name }`) → `add_tags` with `value = names.join(", ")`; `description_edit` (string) → `set_description`; `type_edit` → `set_type` with `valueForDisplay`; `status_edit` → `set_status` with `valueForDisplay`; `transfer_set_source` / `transfer_set_destination` (value `{ id }`) → `set_transfer_source_account` / `set_transfer_destination_account` with `String(value.id)`.
  Anything else goes to `unmapped` (raw object kept); `unmapped` is omitted when both lists are empty.

- [ ] **Step 1: Write the fixture** `src/test/fixtures/apix/rules.json`: `{ items: [...], numTotalItems: 4, listSize: 4, navStart: 1 }` with four synthetic rules covering: (a) `description:phrase` + `tag_add` of two tags (one nested, `relativeName` ≠ `name`); (b) `amount:gt` (int value) + `type_edit` (`value: 3`, `valueForDisplay: "Transfer"`) + `status_edit` (`value: 0`, `valueForDisplay: "Cleared"`); (c) `account:equal` (`value: 123`, `valueForDisplay: "Main checking"`) + `transfer_set_destination` (`value: { id: 456, name: "Savings" }`); (d) a filter `{ filter: "memo", matchType: "contains_text", value: "x" }` and an action `{ action: "attachment_add", value: 1 }` that no table knows.

- [ ] **Step 2: Write the failing tests**

```ts
it("maps every known filter and action onto the rule engine's vocabulary", () => {
  const rules = fixtureData("apix/rules.json").items.map(mapApixRule);
  expect(rules[0]).toEqual({ id: "1", filters: [{ field: "description", operator: "contains_phrase", value: "super pharm" }], actions: [{ type: "add_tags", value: "Groceries, Pharmacy" }] });
  expect(rules[1].filters).toEqual([{ field: "amount", operator: "gt", value: "1000" }]);
  expect(rules[1].actions).toEqual([{ type: "set_type", value: "Transfer" }, { type: "set_status", value: "Cleared" }]);
  expect(rules[2]).toMatchObject({ filters: [{ field: "account", operator: "equals", value: "Main checking" }], actions: [{ type: "set_transfer_destination_account", value: "456" }] });
});

it("keeps what it cannot map under unmapped and omits unmapped when empty", () => {
  const rules = fixtureData("apix/rules.json").items.map(mapApixRule);
  expect(rules[3].filters).toEqual([]);
  expect(rules[3].unmapped).toEqual({ filters: [{ filter: "memo", matchType: "contains_text", value: "x" }], actions: [{ action: "attachment_add", value: 1 }] });
  expect(rules[0]).not.toHaveProperty("unmapped");
});

it("fetchRules pages /apix/rules with the session cookie", async () => {
  const http = fakeHttp({ get: fixtureResponse("apix/rules.json") });
  const rules = await fetchRules({ cookie: "c=1" }, http);
  expect(http.calls.get[0].url).toBe("https://www.buxfer.com/apix/rules?navStart=1");
  expect(rules).toHaveLength(4);
});
```

- [ ] **Step 3: Run to verify failure**
- [ ] **Step 4: Implement `src/apix/rules.ts`; add `unmapped?` to `BuxferRule` in `src/interface.ts`** (`applyRules` ignores `unmapped`; tag names use `name`, not `relativeName`)
- [ ] **Step 5: Run to verify pass**, then `npm run build` — Expected: PASS; `tsc` clean
- [ ] **Step 6: Commit** — `git commit -m "feat(apix): rules from the internal API mapped onto BuxferRule"`

### Task 5: Extraction refactor — delete the HTML scraper

**Files:**
- Delete: `src/rules/scrapeRules.ts`
- Rename: `src/rules/runScrapeRules.ts` → `src/rules/runExtractRules.ts`
- Modify: `src/index.ts`, `package.json` (scripts, dependencies), `src/test/index.test.ts`, `README.md`, `CLAUDE.md`

**Interfaces:**
- Consumes: `extractRules` (Task 4)
- Produces: `export { extractRules } from "./apix/rules";` and `/** @deprecated use extractRules */ export const scrapeAllRules = extractRules;` in `src/index.ts`; npm script `"extract:rules": "npx ts-node src/rules/runExtractRules.ts"`; `scrape:rules` removed.

- [ ] **Step 1: Write the failing test** (extend `src/test/index.test.ts`; remove its `jest.mock("jsdom", …)` line)

```ts
it("exports extractRules and keeps scrapeAllRules as a deprecated alias of it", () => {
  expect(typeof entryPoint.extractRules).toBe("function");
  expect(entryPoint.scrapeAllRules).toBe(entryPoint.extractRules);
});
```

- [ ] **Step 2: Run to verify failure** — `npx jest src/test/index.test.ts` — Expected: FAIL (`extractRules` undefined, or the suite errors on jsdom once the mock is gone)
- [ ] **Step 3: Delete `scrapeRules.ts`; write `runExtractRules.ts`** (calling `extractRules()`, log line `Extracted ${rules.length} rules → ${OUTPUT_FILE}`; output path = `config.rules?.outputFile ?? config.scraper?.outputFile ?? ".scrapedrules.json"`, and `runRuleEngine.ts` reads `engine.rulesFile ?? rules.outputFile ?? scraper.outputFile` the same way); update `src/index.ts`; `npm uninstall jsdom @types/jsdom`; rename the script
- [ ] **Step 4: Replace "scrape"/"scraper" wording in `README.md` and `CLAUDE.md`** (features list, setup, "Scrape your rules" → "Extract your rules", `npm run extract:rules`, the architecture paragraph now describing `src/apix/` as the internal API client; the documented config key becomes `rules.outputFile`, with one line saying the old `scraper.outputFile` is still read). `CLAUDE.md` loses the jsdom caveats.
- [ ] **Step 5: Verify** — `npm run build && npm test` (expect only the live suite failing for the missing `.env.test`, as today) and `grep -rniE "scrap(e|er|ing)" src package.json README.md CLAUDE.md` — Expected: the only hits are `scrapeAllRules` (the alias, with its `@deprecated` line), `.scrapedrules.json`, and the `scraper.outputFile` fallback reads and their one README line
- [ ] **Step 6: Commit** — `git commit -m "refactor: extract rules from Buxfer's internal API, drop the HTML scraper and jsdom"`

### Task 6: Full-history transaction paging in the public client

**Files:**
- Modify: `src/client/buxferApiClient.ts`, `src/interface.ts`
- Test: `src/test/buxferApiClient.paging.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // interface.ts
  export interface BuxferAccount { …existing…; currency?: string; totalCreditLine?: number }
  // BuxferTransaction["type"] union gains "investment purchase" | "investment sale" | "dividend" (the GET vocabulary); existing members stay
  // buxferApiClient.ts
  export class BuxferPagingError extends Error { constructor(public expected: number, public received: number) }
  constructor(email: string, password: string, http: AxiosInstance = axios)   // third optional parameter; all requests go through `http.request`
  async getAllTransactions(queryParams?: Record<string, any>): Promise<BuxferTransaction[]>;
  ```
  `getAllTransactions`: page from 1 while collected < `Number(numTransactions)`, stop on an empty page, dedupe by `id`; if the deduped count ≠ `Number(numTransactions)` of the first page, repeat the whole pull once; still unequal → throw `BuxferPagingError`. Amended after final review: every page's total is compared with page 1's, and a page adding no new ids ends the attempt (see spec §5.2).

- [ ] **Step 1: Write the failing tests**, with a helper `src/test/fakeAxios.ts`: `fakeAxios({ transactions: pages })` returns an object with `request(config)` (answers the `login` endpoint with `{ data: { response: { token: "t" } } }` and the N-th `transactions` request with `{ data: { response: pages[N-1] } }`), `calls` (every config, with its `params`), and `pagesRequested(endpoint): number[]`; plus `rows(from, to)` building `{ id, description: "r", date: "2026-01-01", amount: 1, accountId: 1, type: "expense", status: "cleared" }` for ids `from..to` inclusive and `range(from, to)`.

```ts
it("pages until numTransactions (a string) is reached and dedupes repeated ids", async () => {
  const http = fakeAxios({ transactions: [{ numTransactions: "250", transactions: rows(1, 100) }, { numTransactions: "250", transactions: rows(100, 199) }, { numTransactions: "250", transactions: rows(200, 251) }] });
  const client = new BuxferApiClient("e", "p", http);
  const all = await client.getAllTransactions({ accountId: "7" });
  expect(all.map((t) => t.id)).toEqual(range(1, 251));
  expect(http.pagesRequested("transactions")).toEqual([1, 2, 3]);
  expect(http.calls.every((c) => c.params.accountId === "7")).toBe(true);
});

it("re-pulls once when the count disagrees, then fails naming both counts", async () => {
  const http = fakeAxios({ transactions: [{ numTransactions: "3", transactions: rows(1, 2) }, { numTransactions: "3", transactions: [] }, /* second attempt */ { numTransactions: "3", transactions: rows(1, 2) }, { numTransactions: "3", transactions: [] }] });
  await expect(new BuxferApiClient("e", "p", http).getAllTransactions()).rejects.toThrow(/expected 3 .* received 2/);
});

it("passes no startDate or endDate when none are given", async () => {
  const http = fakeAxios({ transactions: [{ numTransactions: "1", transactions: rows(1, 1) }] });
  await new BuxferApiClient("e", "p", http).getAllTransactions();
  const page1 = http.calls.find((c) => String(c.url).endsWith("/transactions"));
  expect(Object.keys(page1.params).sort()).toEqual(["page", "token"]);
});
```

- [ ] **Step 2: Run to verify failure** — Expected: FAIL, `getAllTransactions is not a function`
- [ ] **Step 3: Implement** — thread `http` through `makeApiRequest` (`this.http.request(config)`); add a private `getTransactionsPage(params, page)` returning `{ numTransactions: number; transactions }`; build `getAllTransactions` on it
- [ ] **Step 4: Run to verify pass**; `npm run build`
- [ ] **Step 5: Commit** — `git commit -m "feat(client): getAllTransactions pages the full history; GET-shape account and type fields"`

### Task 7: Snapshot format and atomic writer

**Files:**
- Create: `src/etl/snapshot.ts`
- Modify: `.gitignore` (`snapshots/`, `config.etl.jsonc`)
- Test: `src/test/etl/snapshot.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type SnapshotAccount = BuxferAccount & { details: BuxferAccountDetails | null };
  export interface SnapshotManifest { pulledAt: string; range: { from: string } | null; counts: { accounts: number; tags: number; transactions: number; rules: number; budgets: number }; libraryVersion: string; defaultCurrency: string | null }
  export interface Snapshot { manifest: SnapshotManifest; accounts: SnapshotAccount[]; tags: BuxferTag[]; transactions: BuxferTransaction[]; rules: BuxferRule[]; budgets: BuxferBudget[] }
  export function snapshotDirName(pulledAt: string): string;                      // "2026-12-06T10:15:30.000Z" → "2026-12-06T10-15-30.000Z"
  export async function writeSnapshot(rootDir: string, snapshot: Snapshot): Promise<string>;   // returns the final dir
  export async function readSnapshot(dir: string): Promise<Snapshot>;
  export async function resolveSnapshotDir(rootDir: string, ref: "latest" | string): Promise<string>;  // "latest" = lexically greatest dir name; else the path as given; throws when missing
  ```
  Files: `manifest.json`, `accounts.json`, `tags.json`, `transactions.json`, `rules.json`, `budgets.json`, each `JSON.stringify(_, null, 2)`. Write into `<dir>.tmp`, then `fs.rename` to `<dir>`.

- [ ] **Step 1: Write the failing tests** (in a `fs.mkdtempSync` directory)

```ts
it("writes six files atomically under the pulledAt-derived name and reads them back equal", async () => {
  const dir = await writeSnapshot(root, snap);
  expect(path.basename(dir)).toBe("2026-12-06T10-15-30.000Z");
  expect(fs.readdirSync(dir).sort()).toEqual(["accounts.json", "budgets.json", "manifest.json", "rules.json", "tags.json", "transactions.json"]);
  expect(fs.existsSync(dir + ".tmp")).toBe(false);
  expect(await readSnapshot(dir)).toEqual(snap);
});

it("leaves no final directory when a write fails midway", async () => {
  const broken = { ...snap, transactions: [{ ...snap.transactions[0], amount: BigInt(1) as unknown as number }] };
  await expect(writeSnapshot(root, broken)).rejects.toThrow();
  expect(fs.readdirSync(root).filter((d) => !d.endsWith(".tmp"))).toEqual([]);
});

it("resolves latest by name and a given path as itself", async () => {
  fs.mkdirSync(path.join(root, "2026-12-01T00-00-00.000Z")); fs.mkdirSync(path.join(root, "2026-12-06T10-15-30.000Z"));
  expect(await resolveSnapshotDir(root, "latest")).toBe(path.join(root, "2026-12-06T10-15-30.000Z"));
  expect(await resolveSnapshotDir(root, "/elsewhere/x")).toBe("/elsewhere/x");
  await expect(resolveSnapshotDir(path.join(root, "empty"), "latest")).rejects.toThrow("empty");
});
```

- [ ] **Step 2: Run to verify failure**
- [ ] **Step 3: Implement `src/etl/snapshot.ts`; add the two `.gitignore` lines**
- [ ] **Step 4: Run to verify pass**
- [ ] **Step 5: Commit** — `git commit -m "feat(etl): snapshot format with atomic writer"`

### Task 8: Extract orchestrator

**Files:**
- Create: `src/etl/extract.ts`
- Test: `src/test/etl/extract.test.ts`

**Interfaces:**
- Consumes: `BuxferApiClient.getAllTransactions/getAccounts/getTags/getBudgets` (Task 6), `loginWebSession` (1), `fetchAccountDetails` (3), `fetchRules` (4), `Snapshot` types (7)
- Produces:
  ```ts
  export interface ExtractDeps { api: Pick<BuxferApiClient, "getAccounts" | "getTags" | "getBudgets" | "getAllTransactions">; apix: { login: () => Promise<WebSession>; accounts: (s: WebSession) => Promise<BuxferAccountDetails[]>; rules: (s: WebSession) => Promise<BuxferRule[]> }; now: () => Date; libraryVersion: string; log: (line: string) => void }
  export interface ExtractOptions { from?: string }   // "YYYY-MM-DD"; when set, transactions are queried with { startDate: from, endDate: today }
  export function mergeAccounts(api: BuxferAccount[], details: BuxferAccountDetails[]): SnapshotAccount[];
  export function defaultCurrencyOf(accounts: SnapshotAccount[]): string | null;  // public-API currency of the first account whose details.currency is null
  export async function extractSnapshot(deps: ExtractDeps, opts: ExtractOptions): Promise<Snapshot>;
  export function productionDeps(env: { BUXFER_EMAIL: string; BUXFER_PASSWORD: string }): ExtractDeps;  // wires axios, apix http, the real client
  ```
  Order: public API pulls, then one `apix.login`, then accounts details and rules, then merge and manifest. An account id present on one side only is kept (`details: null`) and logged as `account <id> (<name>) has no apix details` / `apix account <id> not in public API` — the latter is dropped.

- [ ] **Step 1: Write the failing tests**, with a `fakeExtractDeps()` helper in the test file: literal arrays for two accounts (ids 1 and 2; account 1 `currency: "ILS"` with details `{ typeName: "Checking", currency: null }`, account 2 with no details), one tag, three transactions, one rule, no budgets; `now` fixed to `2026-12-06T10:15:30.000Z`; `libraryVersion: "1.3.0"`; counters `apix.loginCalls` and `api.lastTransactionParams`; `log` collecting lines.

```ts
it("pulls everything, logs in to apix once, merges details by id and fills the manifest", async () => {
  const snap = await extractSnapshot(deps, {});
  expect(deps.apix.loginCalls).toBe(1);
  expect(snap.accounts[0].details?.typeName).toBe("Checking");
  expect(snap.manifest).toEqual({ pulledAt: "2026-12-06T10:15:30.000Z", range: null, counts: { accounts: 2, tags: 1, transactions: 3, rules: 1, budgets: 0 }, libraryVersion: "1.3.0", defaultCurrency: "ILS" });
});

it("keeps an account missing from apix with details null and names it in the log", async () => { /* second api account has no details; expect details null and a log line containing its id */ });

it("passes --from through as startDate with today as endDate", async () => {
  await extractSnapshot(deps, { from: "2024-01-01" });
  expect(deps.api.lastTransactionParams).toEqual({ startDate: "2024-01-01", endDate: "2026-12-06" });
});
```

- [ ] **Step 2: Run to verify failure**
- [ ] **Step 3: Implement `src/etl/extract.ts`** (`libraryVersion` from `package.json` in `productionDeps`)
- [ ] **Step 4: Run to verify pass**
- [ ] **Step 5: Commit** — `git commit -m "feat(etl): extract orchestrator merging public API and apix into a snapshot"`

### Task 9: `etl extract` CLI

**Files:**
- Create: `src/etl/cli.ts`, `src/etl/args.ts`
- Modify: `package.json` (`"etl": "npx ts-node src/etl/cli.ts"`), `README.md` (an "ETL" section: the command, `--from`, `--out`, where snapshots land, that `load` arrives in Phase 1), `CLAUDE.md` (command line)
- Test: `src/test/etl/args.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ExtractArgs { command: "extract"; from?: string; out: string }   // out default "snapshots"
  export class UsageError extends Error {}
  export function parseArgs(argv: string[]): ExtractArgs;  // throws UsageError for an unknown command, an unknown flag, or a --from that is not a real YYYY-MM-DD (use date-fns parse/isValid)
  ```
  `cli.ts`: `parseArgs(process.argv.slice(2))` → `extractSnapshot(productionDeps(env), { from })` → `writeSnapshot(out, snapshot)` → prints the manifest counts and the directory; exit 1 on any error with its message; exit 2 on `UsageError` with the usage text.

- [ ] **Step 1: Write the failing tests**

```ts
it("parses extract with defaults", () => expect(parseArgs(["extract"])).toEqual({ command: "extract", out: "snapshots" }));
it("accepts --from and --out", () => expect(parseArgs(["extract", "--from", "2024-01-01", "--out", "x"])).toEqual({ command: "extract", from: "2024-01-01", out: "x" }));
it.each([["2026-13-01"], ["yesterday"], ["2026-1-5"]])("refuses --from %s before anything runs", (bad) => {
  expect(() => parseArgs(["extract", "--from", bad])).toThrow(UsageError);
  expect(() => parseArgs(["extract", "--from", bad])).toThrow("--from");
});
it("refuses an unknown command", () => expect(() => parseArgs(["load"])).toThrow(UsageError));
```

- [ ] **Step 2: Run to verify failure**
- [ ] **Step 3: Implement `args.ts` and `cli.ts`; add the npm script; write the README and CLAUDE.md lines**
- [ ] **Step 4: Run to verify pass**; then a manual run: `npm run etl -- extract --from 2026-11-01` with real credentials — Expected: a new `snapshots/<ts>/` with six files, counts printed, and `accounts.json` entries carrying `details.typeName`
- [ ] **Step 5: Commit** — `git commit -m "feat(etl): extract command writing dated snapshots"`

### Task 10: `run:rules` leaves descriptions alone

**Files:**
- Modify: `src/rules/ruleEngine.ts`, `src/rules/runRuleEngine.ts`, `README.md` (rule engine section)
- Test: `src/test/ruleEngine.test.ts`

**Interfaces:**
- Produces: `export function stripDescriptionActions(rules: BuxferRule[]): { rules: BuxferRule[]; stripped: number }` — removes `set_description` and `remove_words_from_description` actions; a rule left with no actions is dropped; `stripped` counts removed actions. `runRuleEngine.ts` applies it unless `--allow-description-actions` is in `process.argv`, and logs `Skipped ${stripped} description-editing action(s); pass --allow-description-actions to apply them`.

- [ ] **Step 1: Write the failing tests**

```ts
it("strips the two description-editing actions and drops rules left empty", () => {
  const { rules, stripped } = stripDescriptionActions([
    { id: "1", filters: [], actions: [{ type: "add_tags", value: "a" }, { type: "set_description", value: "x" }] },
    { id: "2", filters: [], actions: [{ type: "remove_words_from_description", value: "y" }] },
  ]);
  expect(rules).toEqual([{ id: "1", filters: [], actions: [{ type: "add_tags", value: "a" }] }]);
  expect(stripped).toBe(2);
});
```

- [ ] **Step 2: Run to verify failure** → **Step 3: Implement** → **Step 4: Run to verify pass**
- [ ] **Step 5: Commit** — `git commit -m "feat(rules): run:rules skips description-editing actions unless allowed"`

### Task 11: Synthetic snapshot fixture generator

**Files:**
- Create: `scripts/gen-snapshot-fixture.ts`, `src/test/fixtures/snapshot/` (the six files, committed)
- Modify: `package.json` (`"fixture:snapshot": "npx ts-node scripts/gen-snapshot-fixture.ts"`), `tsconfig.json` (`"exclude": ["scripts"]` so `tsc` does not emit it into `lib/`)
- Test: `src/test/etl/fixture.test.ts`

**Interfaces:**
- Produces: a deterministic `Snapshot` (seeded PRNG, seed `20261206`) with: 7 accounts, one per Buxfer type (`Checking 0, Savings 1, Credit card 2, Investment 4, Loan 5, House 8, Pension 21`), names in the `<number>-<bank> <label>` shape for five of them and no digits for two, one `USD` and the rest `ILS` (details currency `null`), one with `status: "closed"`; a tag tree three levels deep with two leaves sharing a `name` under different parents; ~60 transactions covering every GET `type` in §6 incl. one `refund` and one `sharedBill`, a two-sided transfer, two one-sided transfers that mirror each other three days apart, a two-sided transfer between the ILS checking and the USD account, `Opening balance` and `Balance adjustment` one-sided rows in the checking, the pension and the loan, an `Equity Appraisal` row in the house, a pending row, a future-dated row, a zero-amount row, a row tagged `added-by-moneyman-etl` whose description contains ` | `; four rules (reusing Task 4's shapes); two budgets (one on a leaf, one on a parent tag). `readSnapshot("src/test/fixtures/snapshot")` must succeed.

- [ ] **Step 1: Write the failing test**

```ts
it("the committed fixture is a readable snapshot that covers the cases the mapping tests need", async () => {
  const snap = await readSnapshot("src/test/fixtures/snapshot");
  expect(new Set(snap.accounts.map((a) => a.details?.typeName))).toEqual(new Set(["Checking", "Savings", "Credit card", "Investment", "Loan", "House", "Pension"]));
  expect(snap.transactions.some((t) => t.fromAccount && t.toAccount)).toBe(true);
  expect(snap.transactions.filter((t) => t.description === "Balance adjustment").length).toBeGreaterThanOrEqual(3);
  expect(snap.transactions.some((t) => t.tagNames?.includes("added-by-moneyman-etl") && t.description.includes(" | "))).toBe(true);
  expect(snap.transactions.some((t) => t.isFutureDated)).toBe(true);
  expect(snap.manifest.counts.transactions).toBe(snap.transactions.length);
});
it("regenerating the fixture is byte-identical", () => { /* run the generator into a temp dir; compare each file to the committed one */ });
```

- [ ] **Step 2: Run to verify failure** → **Step 3: Write the generator (a small LCG/mulberry32 PRNG; no real names, descriptions or figures) and run `npm run fixture:snapshot`** → **Step 4: Run to verify pass**; `npm run build` emits nothing under `lib/scripts`
- [ ] **Step 5: Commit** — `git commit -m "test: synthetic snapshot fixture and its generator"`

### Task 12: Docs, exports and version

**Files:**
- Modify: `src/index.ts` (export `extractSnapshot`, `productionDeps`, `writeSnapshot`, `readSnapshot`, `resolveSnapshotDir`, the `Snapshot*` types, `BuxferAccountDetails`), `README.md` (Change Log `1.3.0 Buxfer internal-API client, extract command and snapshots, rules via internal API, run:rules description guard`), `package.json` (`"version": "1.3.0"`), `CLAUDE.md` (architecture: `src/apix/`, `src/etl/`, the snapshot layout, `npm run etl -- extract`, the three-places rule for new filter/action types now naming `src/apix/rules.ts` instead of the scraper)
- Test: `src/test/index.test.ts`

- [ ] **Step 1: Write the failing test** — `it("exports the extract API", () => { for (const n of ["extractSnapshot", "writeSnapshot", "readSnapshot", "resolveSnapshotDir", "extractRules"]) expect(typeof entryPoint[n]).toBe("function"); })`
- [ ] **Step 2: Run to verify failure** → **Step 3: Make the edits** → **Step 4: `npm run build && npm test && npx prettier --check src/apix src/etl scripts src/test/apix src/test/etl`** — Expected: build clean; all offline suites pass; prettier clean on new files
- [ ] **Step 5: Commit** — `git commit -m "chore: 1.3.0 — document the extraction stack and export it"`
