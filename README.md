# buxfer-ts-client

[![License](http://img.shields.io/:license-MIT-blue.svg)](https://github.com/nissant/buxfer-ts-client/blob/main/LICENSE)
[![NPM](buxfer-ts-client)](https://nodei.co/npm/buxfer-ts-client/)

buxfer-ts-client is an easy-to-use TypeScript client library for the [Buxfer API](https://www.buxfer.com/help/api), with a built-in rule engine that extracts your Buxfer rules and applies them to transactions in bulk.

---

# Features

- Full Buxfer REST API support
- Automatic transaction deduplication when adding transactions
- **Rule engine** — extract your Buxfer rules and apply them to transactions programmatically
- **Rule extraction** — exports all your Buxfer rules to a local JSON file through Buxfer's internal JSON API
- Integrated with [moneyman](https://github.com/daniel-hauser/moneyman)
- Tested on Windows 11 (WSL2)

---

# Setup

## 1. Install dependencies

```bash
npm install
```

## 2. Configure credentials

Create a `.env` file in the project root (it is gitignored):

```
BUXFER_EMAIL=your@email.com
BUXFER_PASSWORD=your_password
```

These credentials are used both by the API client and the rules extraction to authenticate with Buxfer.

## 3. Configure the rule engine

Create a `config.rules.jsonc` file in the project root (it is gitignored). A full example:

```jsonc
{
    "engine": {
        // Number of days back from today to fetch and process transactions (default: 20)
        "daysBack": 20,

        // Path to the extracted rules file (relative to project root)
        "rulesFile": ".scrapedrules.json",

        // Optional: additional query filters passed to getTransactions.
        // Keys map to GetTransactionsQueryParameters fields.
        // Default: only the date range is applied.
        "queryParameters": {
            "tagName": "added-by-moneyman-etl"
        }
    },
    "rules": {
        // Output path for the extracted rules JSON file (relative to project root)
        "outputFile": ".scrapedrules.json"
    }
}
```

The old key `scraper.outputFile` is still read.

### `engine.queryParameters` supported keys

These map directly to [Buxfer GET /transactions](https://www.buxfer.com/help/api#transactions) query parameters:

| Key | Description |
|---|---|
| `tagName` | Filter by tag name |
| `tagId` | Filter by tag ID |
| `accountId` | Filter by account ID |
| `accountName` | Filter by account name |
| `status` | `cleared` \| `pending` \| `reconciled` |

---

# Rule Engine

The rule engine applies your Buxfer rules to transactions fetched from the API and commits the changes back via `transaction_edit`.

## Extract your rules

Exports all rules from your Buxfer account to `.scrapedrules.json` (or the path configured in `rules.outputFile`):

```bash
npm run extract:rules
```

This logs in to Buxfer's internal API using your `.env` credentials and reads all your rules.

## Run the rule engine

Fetches transactions for the configured date range, applies matching rules, and edits the updated transactions in Buxfer:

```bash
npm run run:rules
```

Output example:
```
Loaded 247 rules from /path/to/.scrapedrules.json
Fetched 12 transactions
Edit complete — successful batches: 1, failed: 0

12 transaction(s) updated by rules:
  2026-03-18  Supermarket purchase  54.90  [Groceries, Food]
  2026-03-17  Monthly subscription  9.99   [Entertainment]
```

### How rules are applied

- All filters on a rule must match (AND logic)
- Multiple rules can match one transaction — all are applied in order
- Only transactions matched by at least one rule are edited
- `set_description` and `remove_words_from_description` actions are skipped by default, because a description is part of a transaction's identity downstream; pass `npm run run:rules -- --allow-description-actions` to apply them.

### Supported filter fields and operators

| Field | Operators |
|---|---|
| `description` | `contains`, `contains_phrase`, `equals`, `starts_with`, `matches_wildcard` |
| `amount` | `equals`, `lt`, `gt`, `lte`, `gte` |
| `date` | `equals`, `lt`, `gt` |
| `account` | `equals`, `contains` |
| `type` | `equals`, `contains` |

### Supported actions

| Action | Effect |
|---|---|
| `add_tags` | Appends tags to the transaction (comma-separated) |
| `set_description` | Replaces the description |
| `remove_words_from_description` | Strips specified words from the description |
| `set_type` | Sets the transaction type |
| `set_status` | Sets the transaction status |
| `set_transfer_source_account` | Sets `fromAccountId` |
| `set_transfer_destination_account` | Sets `toAccountId` |

---

# ETL

`npm run etl -- extract` pulls a full snapshot of your Buxfer account: accounts with their types, tags, every transaction, rules and budgets. They are written as six JSON files to `snapshots/<timestamp>/` (`snapshots/` is gitignored). It reads the whole history by default; pass `--from YYYY-MM-DD` to narrow it, and `--out <dir>` to change the root directory. Credentials come from `BUXFER_EMAIL` / `BUXFER_PASSWORD` in `.env`.

## Loading a snapshot into Goaldy

```bash
npm run etl -- load --snapshot latest [--out snapshots] [--tags keep|replace|none] [--dry-run] [--reset] [--skip transactions|balances|budgets]...
npm run etl -- run [--from YYYY-MM-DD] [--out snapshots] [same flags]   # extract, then load that snapshot
```

`load` reads `config.etl.jsonc` from the project root (gitignored) and the Goaldy API token from the environment variable named by `goaldy.tokenEnv`. A missing token or config exits with status 1.

```jsonc
{
  "goaldy": { "baseUrl": "http://localhost:3100", "tokenEnv": "GOALDY_TOKEN" },
  "load": { "tags": "keep" }, // "keep" | "replace" | "none": keep = never overwrite tags Goaldy already has (default); replace = re-sync tags from Buxfer; none = load rows untagged
  "accounts": {
    // keyed by Buxfer account id: pin to a Goaldy account, or leave the account out of the load
    "1001": { "goaldyAccountId": "acc_example_1" },
    "1002": "skip",
    // an id that transactions reference but Buxfer no longer lists (closed or deleted) is reported, never invented:
    // decide per id with "skip", { goaldyAccountId } or a create entry (archived defaults to true)
    "2001": { "create": { "type": "savings", "currency": "ILS", "name": "Old savings", "archived": true } }
  }
}
```

Steps, in order: (reset), resolve accounts (matched by account number, then name, else created; any refusal aborts before the first write; account numbers are normalised like moneyman's (masks and leading zeros removed); an account number shared by several accounts is ignored for those accounts, with a warning), tag tree, transactions, balances, budgets. Re-running is idempotent: existing transactions are skipped, balances and budgets report `unchanged`.

- `--dry-run` performs only reads, prints the account resolution table, tags to create, planned batches, withheld rows per reason and, per ledger account, `Buxfer balance / loaded sum / expected adjustment / withheld`, then the planned report under a `DRY RUN` banner. Nothing is written. With `--reset`, the dry-run resolution table is computed against the current (un-wiped) Goaldy accounts, so it may say "matched" where the real reset run will create.
- `--reset` is destructive: it calls `DELETE /api/data` with `{ confirm: "DELETE" }` on the Goaldy instance first, wiping its financial data. Combine with `--dry-run` to see it announced without running it.
- `--tags keep|replace|none` overrides `load.tags`. The default is `keep`: a re-run never overwrites tags Goaldy already holds. `replace` re-syncs tags from Buxfer. `none` sends the rows without Buxfer tags and never clears tags already in Goaldy.
- **Cutover recipe.** (a) The first migration run used `--tags replace` to pass the Buxfer tags; the default is now `keep`. (b) After cutover, either run `POST /api/rules/rerun` once in Goaldy (preview with `GET /api/rules/rerun`): ETL-written tags are `category_source api`, so rules may replace them, while hand-set `user` tags are protected unless `rules_overwrite_manual_tags` is on; or load with `--tags none` and the `process_rules_on_ingest` household setting on, so Goaldy tags the rows itself (its on-ingest rule pass only sees untagged rows).
- `--skip` drops a step (repeatable).
- The report is printed and, on a real run, written as `report.json` next to the snapshot. It counts accounts matched/created/skipped/refused, tags created, transactions created/skipped/errors/withheld, transfers linked, balances, valuations and budgets.

---

# API Client Usage

```typescript
import { BuxferApiClient, GetTransactionsQueryParameters, BuxferTransaction, AddTransactionsResponse } from "buxfer-ts-client";

// Creating client
const client = new BuxferApiClient("<your email>", "<your password>");

// Getting all accounts
const accounts = await client.getAccounts();

// Getting all tags
const tags = await client.getTags();

// Getting last 100 transactions
const transactions = await client.getTransactions();

// Getting the whole history (pages until Buxfer's count is reached)
const all = await client.getAllTransactions();

// Getting transactions by date range and tag
const queryParams = new GetTransactionsQueryParameters();
queryParams.startDate = "2024-01-01";
queryParams.endDate = "2024-02-01";
queryParams.tagName = "my-tag";
const filtered = await client.getTransactions(queryParams.getAttributesAsRecord());

// Add transactions (with automatic deduplication)
const mockTrx: BuxferTransaction = {
  description: "Paycheck",
  amount: 4000,
  date: "2024-01-15",
  type: "income",
  status: "cleared",
  accountId: 1000001,
};
const response: AddTransactionsResponse = await client.addTransactions([mockTrx]);

// Edit transactions in bulk
await client.editTransactionBulks([{ ...mockTrx, id: 12345, tags: "salary" }]);

// Delete a transaction
await client.deleteTransaction("12345");
```

`getAllTransactions` throws `BuxferPagingError` when Buxfer's transaction count cannot be reconciled.

---

## Roadmap

- Support automatic pagination to retrieve more than 100 transactions at a time

---

# FAQ

Having troubles?

- Ask on Twitter [@NissanTagar](https://twitter.com/NissanTagar)
- E-mail me [tnisan@gmail.com](tnisan@gmail.com)

---

# How to improve it?

Create a fork of [buxfer-ts-client](https://github.com/nissant/buxfer-ts-client/fork).

Did you change it? [Submit a pull request](https://github.com/nissant/buxfer-ts-client/pull/new/master).

# License

Licensed under the MIT License. You can use this library for any kind of software: open source, commercial, proprietary.

# Change Log

1.4.3 account numbers are normalised like moneyman's (masks and leading zeros removed) so Goaldy matches both
1.4.2 default `--tags` is `keep`: a re-run never overwrites tags Goaldy already holds
1.4.1 ETL splits every ` | `-joined description into description + notes (the moneyman marker tag is retagged away in Buxfer)
1.4.0 ETL load into Goaldy: accounts, tags, transactions with hints, balances, budgets; dry-run and report; BuxferBudget now matches the public API's real shape (numeric ids, tagId, limit as a number, periodSize/periodUnit) — a breaking type change for consumers reading budgets; BuxferTransaction.accountId is now optional and status widened (GET-shape honesty) — strict consumers reading GET results may need type updates
1.3.0 Buxfer internal-API client, extract command and snapshots, rules via internal API, run:rules description guard.
1.2.0 Rule engine, rule scraper, bulk edit support.
1.0.0 First version.
