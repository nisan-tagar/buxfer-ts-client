export type Paths = import("./openapi").paths;
export type Schemas = import("./openapi").components["schemas"];

/** The surface the loaders use; the real client and the test fake both implement it. */
export interface GoaldyAccount {
  id: string;
  name: string;
  type: string;
  currency: string;
  accountNumber: string | null;
  isClosed: boolean;
  /** Loans only; on means a valuation write posts interest. Read-only here. */
  postLoanInterest?: boolean;
}

export interface GoaldyTag {
  id: string;
  parentId: string | null;
  name: string;
  path: string;
}

export interface IngestItem {
  account_id: string;
  date: string;
  amount: number;
  description?: string;
  notes?: string | null;
  currency?: string;
  type?: string;
  external_id?: string | null;
  source?: "buxfer" | "api";
  status?: "cleared" | "pending";
  investment_type?: "buy" | "sell" | "dividend" | null;
  tags?: string[];
  transfer?: { group: string };
  adjustmentKind?: "opening" | "balance";
}

export interface IngestResult {
  created: number;
  skipped: number;
  toReconcile: number;
  errors: { index: number; message: string }[];
  warnings: { index: number; message: string }[];
  ids: (string | null)[];
  transfers: {
    linked: number;
    toReview: number;
    ambiguous: number;
    orphans: number;
    placeholdersReplaced: number;
    hinted?: {
      linked: number;
      alreadyLinked: number;
      unresolved: { group: string; reason: string }[];
    };
  };
}

export type BalanceResult =
  | {
      basis: "ledger";
      method: "opening" | "adjustment";
      delta: number;
      txId: string | null;
    }
  | {
      basis: "valuation";
      outcome: "created" | "updated" | "unchanged";
      valuationId: string;
    };

export interface GoaldyApi {
  /** GET /api/accounts (unwrap .data), plus GET /api/accounts?archived=1 */
  listAccounts(): Promise<GoaldyAccount[]>;
  createAccount(a: {
    name: string;
    type: string;
    currency: string;
    institution: string | null;
    accountNumber: string | null;
  }): Promise<GoaldyAccount>;
  patchAccount(
    id: string,
    patch: { accountNumber?: string },
  ): Promise<GoaldyAccount>;
  archiveAccount(id: string): Promise<void>;
  tagTree(): Promise<GoaldyTag[]>;
  createTag(t: { name: string; parentId: string | null }): Promise<GoaldyTag>;
  ingest(
    items: IngestItem[],
    options: { onExisting: { tags: "keep" | "replace" } },
  ): Promise<IngestResult>;
  putBalance(
    accountId: string,
    obs: {
      asOfDate: string;
      value: number;
      method: "auto";
      source: "scraper";
    },
  ): Promise<BalanceResult>;
  putValuations(
    accountId: string,
    rows: { asOfDate: string; value: number }[],
  ): Promise<{ created: number; updated: number; unchanged: number }>;
  getBudget(tagId: string): Promise<{
    amount: number;
    currency: string;
    period: string;
    type: "expense" | "income" | null;
  } | null>;
  putBudget(
    tagId: string,
    b: {
      amount: number;
      currency: string;
      period: string;
      type: "expense" | "income";
    },
  ): Promise<void>;
  /** DELETE /api/data { confirm: "DELETE" } */
  deleteFinancialData(): Promise<void>;
}

// Compile-time drift checks against the generated OpenAPI types: a renamed or
// removed field in Goaldy fails tsc here. Direction matters: what we SEND must
// be assignable to the schema; what we READ must be assignable from it.
// The generated IngestItem.source is a wider enum, and `tags`/`transfer` also
// accept null, so our narrower request type is assignable to it.
export type _IngestItemCheck = IngestItem extends Schemas["IngestItem"]
  ? true
  : never;
// Results we read: the schema must supply every field we rely on.
export type _IngestResultCheck = Schemas["BatchResult"] extends IngestResult
  ? true
  : never;
export type _BalanceResultCheck =
  Schemas["BalanceObservationResult"] extends BalanceResult & {
    accountId: string;
  }
    ? true
    : never;
// Key-level checks: every optional key we send must still exist in the schema
// (a plain `extends` tolerates extra properties, so a rename would slip by).
export type _IngestItemKeysCheck =
  keyof IngestItem extends keyof Schemas["IngestItem"] ? true : never;
export type _BalanceObsKeysCheck =
  | "asOfDate"
  | "value"
  | "method"
  | "source" extends keyof Schemas["BalanceObservation"]
  ? true
  : never;
// What getBudget reads from the generation.
export type _TagBudgetCheck = Schemas["TagBudget"] extends {
  amount: number;
  currency: string;
  period: string;
  type: "expense" | "income" | null;
}
  ? true
  : never;
export type _AccountCheck = Schemas["Account"] extends GoaldyAccount
  ? true
  : never;
// Schemas["Tag"] has no `path` (only the tree route computes it), so check the
// shared fields only.
export type _TagCheck =
  Schemas["Tag"] extends Omit<GoaldyTag, "path"> ? true : never;
const _checks: [
  _IngestItemCheck,
  _IngestResultCheck,
  _BalanceResultCheck,
  _AccountCheck,
  _TagCheck,
  _IngestItemKeysCheck,
  _BalanceObsKeysCheck,
  _TagBudgetCheck,
] = [true, true, true, true, true, true, true, true];
void _checks;
