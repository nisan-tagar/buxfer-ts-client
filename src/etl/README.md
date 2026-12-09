# The ETL run, step by step

`npm run etl -- run` is two stages joined by a snapshot on disk: **extract** pulls everything Buxfer has into `snapshots/<timestamp>/`, **load** transforms that snapshot and writes it into Goaldy through its public REST API. `extract` and `load` can also run on their own. Nothing in this module scrapes HTML; the two Buxfer sources are its public REST API (`src/client/`) and its internal JSON API (`src/apix/`).

Design and decisions: `docs/superpowers/specs/2026-12-06-buxfer-goaldy-etl-design.md`. Flags and config schema: the ETL section of the repository `README.md`.

## The whole run

```mermaid
flowchart TD
    CLI["etl run / extract / load<br/>(src/etl/cli.ts, args.ts)"] --> CFG["load and run: read config.etl.jsonc and the Goaldy token<br/>before any network call (extract needs neither)"]
    CFG --> EX

    subgraph EX["Extract (src/etl/extract.ts)"]
        direction TB
        E1["public API login<br/>accounts, tags, budgets"] --> E2["transactions: every page, whole history<br/>(page totals re-checked; a mid-pull change re-pulls once)"]
        E2 --> E3["internal API login<br/>account details (types), rules"]
        E3 --> E4["merge accounts by id<br/>details: null when the internal API has no match"]
        E4 --> E5["write snapshots/&lt;ts&gt;.tmp then rename<br/>manifest, accounts, tags, transactions, rules, budgets"]
    end

    EX --> LD

    subgraph LD["Load (src/etl/load/load.ts)"]
        direction TB
        L0["--reset? DELETE /api/data {confirm: DELETE}"] --> L1["1. accounts: list Goaldy (live + archived) → plan → execute<br/>any refusal aborts here, before any write"]
        L1 --> L1b["list Goaldy again → goaldyTypeOf (created accounts included)"]
        L1b --> L2["2. tags: tag tree → plan missing paths → create parents first"]
        L2 --> L3["3. transactions: map rows → items, withheld, observations<br/>ingest in batches of 500, a hint group never split"]
        L3 --> L4["4. balances: ledger + investment → PUT balance (Buxfer's figure)<br/>house / pension / loan → valuation series"]
        L4 --> L5["5. budgets: Buxfer budget → leaf tag generation<br/>GET first, PUT only when it differs"]
        L5 --> L6["6. report: text on stdout, report.json in the snapshot dir"]
    end
```

- `--dry-run` runs the same plan but performs only reads against Goaldy (`GET` accounts, tag tree, budgets): it prints the account resolution table, the tags it would create, the planned batches, every withheld leg by reason and, per account, `Buxfer balance / loaded sum / expected adjustment / withheld`. Nothing is written to Goaldy and no `report.json` is produced; `run --dry-run` still extracts and writes the snapshot to disk, and `--reset` is only announced.
- `--skip transactions|balances|budgets` leaves a step out (repeatable). `--tags keep|replace|none` decides what happens to tags on rows Goaldy already holds (`keep` is the default, so a re-run never overwrites tags Goaldy already holds; `replace` re-syncs tags from Buxfer; `none` sends no tags at all so Goaldy's own rules can tag the rows).
- Exit codes: `2` for a usage error, `1` for anything else (a refusal, a Goaldy HTTP error, a missing token), `0` otherwise.

## How a Buxfer account finds its Goaldy account

The plan is computed by `planAccounts` in `src/etl/map/accounts.ts` from three inputs: the snapshot's accounts (public API record plus internal-API details), Goaldy's account list (live **and** archived), and the `accounts` map in `config.etl.jsonc`, keyed by Buxfer account id. No Buxfer id is ever stored in Goaldy; identity rests on the account number, then the name.

```mermaid
flowchart TD
    A["Buxfer account listed in the snapshot"] --> S{"config entry?"}
    S -- skip --> SKIP["skip: its rows are withheld as 'account not loaded'"]
    S -- "{ create }" --> REF1["refuse: create is only for accounts Buxfer no longer lists"]
    S -- "{ goaldyAccountId } or none" --> V{"details from the internal API?<br/>type in the map?<br/>currency known?"}
    V -- no --> REF2["refuse (no details / unmapped type / no currency)"]
    V -- yes --> N["account number = leading 4+ digit run or masked suffix in the Buxfer name, masks and leading zeros removed (as moneyman sends it)<br/>shared by 2+ accounts without a config entry → treated as absent, with a warning"]
    N --> O{"{ goaldyAccountId }?"}
    O -- "yes, exists in Goaldy" --> M1["matched-by-override"]
    O -- "yes, unknown id" --> REF3["refuse"]
    O -- no --> NUM{"a Goaldy account with that accountNumber?"}
    NUM -- yes --> M2["matched-by-number"]
    NUM -- no --> NAME{"a Goaldy account with the same name<br/>(trimmed, case-insensitive)?"}
    NAME -- yes --> M3["matched-by-name<br/>+ patch its number if Goaldy has none"]
    NAME -- no --> CR["create: name, mapped type, currency,<br/>bank as institution, number; archived unless Buxfer's status is 'active'"]
    M1 & M2 & M3 --> CHK{"same currency and type?"}
    CHK -- no --> REF4["refuse (currency or type mismatch)"]
    CHK -- yes --> OK["mapped; warn if the Goaldy loan posts interest automatically"]
```

Rules worth knowing:

- **Order matters only when several could apply**: an explicit `goaldyAccountId` wins over the number, the number over the name, and creation is the last resort. A number match and a name match that point at different Goaldy accounts is not special-cased: the number wins.
- **Type and currency are checked on every match**, override included. A Buxfer `Checking` account can never attach to a Goaldy `savings` account, and an ILS account never to a USD one. The Buxfer type comes from the internal API (`Checking`, `Savings`, `Credit card`, `Investment`, `Loan`, `House`, `Pension`) and maps one-to-one onto Goaldy's types; anything else is refused rather than guessed.
- **Account numbers are normalised like moneyman's.** moneyman sends a card's last 4 digits and a bank account number without its leading zero, so the number is the leading digit run (`059641-…` → `59641`) or a masked token (`… xxxx2501` → `2501`) with mask characters and leading zeros removed, at least 4 digits; both sides of every comparison are normalised. A number match whose stored Goaldy number differs only by normalisation (`058734`, `xxxx2501`) also rewrites it to the normalised form, because moneyman's route compares exactly.
- **A shared bank prefix is not an account number.** When two or more listed accounts without a config entry share the same normalised number, the number is ignored for each of them (no number match, no number written on creation) and the report carries a warning.
- **Refusals abort the run before any write to Goaldy**, including before a `--reset` wipe: the plan is evaluated against the current Goaldy accounts first, and only a clean plan proceeds. In a dry run the resolution table is printed and then the refusals are reported; the fix is always a config entry. (`run` has already written its snapshot to disk by then, which is harmless.)
- **Accounts Buxfer no longer lists** (rows reference an account id that is not in `accounts.json`) never get invented. They appear in the report with their row counts, and their rows stay withheld as `account absent from Buxfer` until the config maps them: `{ "goaldyAccountId": "…" }` (existence check only, since Buxfer knows nothing about them) or `{ "create": { "type", "currency", "name"?, "archived"? } }`; `"skip"` acknowledges one and leaves its rows withheld. A `create` entry first looks for a Goaldy account with that name (live or archived): same type and currency → reused, different → refused, none → created, so a second run matches instead of duplicating; `archived` defaults to `true`.

Once the plan has executed, the loader lists Goaldy's accounts a second time so the types of freshly created accounts are known; that type decides how each row is mapped (ledger account, investment, or valued house / pension / loan).

## What happens to each transaction

`mapTransactions` in `src/etl/map/transactions.ts` turns snapshot rows into ingest items, withheld legs, and balance observations.

1. **Kept or withheld.** Only `cleared` and `reconciled` rows that are not future-dated load (Buxfer's GET API never returns pending or future rows, so they could not be deduplicated). Zero amounts and unknown Buxfer types are withheld with a reason.
2. **Sign and type** come from the Buxfer type: expense −, income +, refund +, investment purchase −, investment sale +, dividend +, transfer by direction. Buxfer's GET amounts are positive; the sign is the ETL's.
3. **Description and notes.** A description containing `|` (space, pipe, space) is split at the first such separator into Goaldy `description` and `notes` (moneyman joins its memo that way because Buxfer's API has no memo field); a bare `|` is left alone, and a stray separator never yields an empty description or an empty note. The split happens under every `--tags` mode.
4. **Tags** travel as full paths (`Parent / Child`), exactly as Buxfer names them; the `added-by-moneyman-etl` marker is dropped. A tag name that resolves to more than one path is not sent and is counted as `untagged ambiguous`; a name with no path is dropped silently. Under `--tags none` no tags are sent.
5. **Transfers.** A two-sided Buxfer transfer becomes two items sharing a `transfer.group` hint, which Goaldy links as a pair. A one-sided transfer becomes one unhinted `transfer` row. A transfer whose accounts differ in currency loads its from-side leg only, because Buxfer records one amount and credits nothing on the receiving side. A Buxfer `settlement` row loads like a one-sided transfer out of its account.
6. **Adjusters.** Buxfer's `Opening balance` and `Balance adjustment` rows become `adjustmentKind` rows in ledger accounts (checking, savings, credit). In valued accounts (house, pension, loan) they are not loaded as rows at all: they become observations for the valuation series.
7. **Natural key.** Goaldy deduplicates on account, date, amount, currency and lower-cased trimmed description, so a second run reports every row as already present and re-links every hinted pair as already linked. The Buxfer id rides along as `external_id` for traceability only.
8. **Batches** of 500 items are sent in order, and a hint group is never split across batches. A failed batch stops the run after the batches that already succeeded; a re-run picks up where it left off.

Withheld legs are counted per reason in the report (`pending`, `future-dated`, `zero amount`, `unmapped type <t>`, `account not loaded`, `account absent from Buxfer`, `no currency`).

## Balances and valuations

- **Ledger accounts and investment accounts** get one `PUT /api/accounts/:id/balance` dated the snapshot day, with **Buxfer's balance as the value**. Goaldy compares it with the sum of the rows it holds and writes the difference as an `opening` adjustment dated before the earliest row (first run) or a dated `adjustment` (later runs); a zero difference writes nothing. That difference is exactly the opening balance Buxfer keeps outside its transactions, which the REST API never exports.
- **House, pension and loan accounts** get a valuation series instead: the account's running balance is rebuilt backwards from Buxfer's current balance through its adjuster rows, transfers and other rows, one point per day something changed, plus a point on the snapshot day. Goaldy upserts one valuation per day, so a re-run reports them unchanged. Negative points on an asset are dropped and counted; a loan's points are stored as amount owed.
- Valuations are sent in chunks of 500 points. A `400` from Goaldy on one account's balance or valuations is reported for that account (`rejected`) and the run continues; any other error stops it.

## Budgets

Each Buxfer budget resolves its tag by `tagId` to a Goaldy path, which must be a **leaf** (Goaldy budgets live on leaf tags only; a budget on a parent tag is skipped and listed). Buxfer type 1 becomes an `expense` budget, type 2 an `income` budget; any other type is skipped. Periods map `1 month → monthly`, `2 month → bimonthly`, `3 month → quarterly`, `1 week → weekly`, `2 week → biweekly`, `1 year → annually`; anything else is skipped with its period named. A budget whose `stopDate` has passed is skipped as `ended`, an unknown tag or a non-positive limit is skipped too, and when the snapshot has no default currency every budget is skipped. The loader reads the current generation first and writes only when amount, currency, period or type differ, so the second run reports every budget unchanged.

## Reading the report

The text report has one block per step; `report.json` beside the snapshot holds the same figures. The lines to read after a real run:

- `Accounts`: matched by number / by name / by override, created, skipped, the warnings, and any `absent from Buxfer` lines that still need a config entry.
- `Transactions`: created, already present, errors, `to reconcile`, and the withheld legs by reason.
- `Transfers`: `hinted linked` on a first run, `already linked` on a re-run; `matcher to review` is what Goaldy's own matcher wants a look at.
- `Balances`: the `opening` / `adjustment` / `unchanged` outcome and the delta per account; on a re-run every delta should be 0.
- `Valuations` and `Budgets`: created / updated / unchanged counts; skipped budgets with their reason.

A healthy second run reads: nothing created, every balance and valuation unchanged, every budget unchanged, every pair already linked.

## Reusing the loader for another source

The extract and the mappers are Buxfer-specific by nature (its two APIs, its row types, its naming conventions). The load half is not: the executors in `src/etl/load/` consume plain plan shapes (`AccountAction[]`, `IngestItem[][]`, a `BalancePlan`, `MappedBudget[]`) and talk to Goaldy's source-neutral API, and the in-memory fake, the report and the refusal/idempotency rules come with them. A second source would be a new extract plus mappers producing those same shapes, plus three small generalisations: config keys by the source's own account ids, withheld reasons naming the source instead of Buxfer, and report wording. The seam is `loadSnapshot` in `src/etl/load/load.ts`. Nobody has asked for this; it is recorded so the boundary is not lost.
