import { IngestItem } from "../goaldy/api";
import { Snapshot } from "../snapshot";
import { BuxferTransaction } from "../../interface";
import { absentAccounts, moneymanJoinSplit } from "./accounts";
import { pathsForTagNames, tagPaths } from "./tags";

export interface MappedTransactions {
  batches: IngestItem[][];
  /** One entry per money leg (a two-sided transfer can have two), not per row. */
  withheld: {
    buxferId: string;
    accountId: string | null;
    reason: string;
    signedAmount: number;
  }[];
  observations: Map<string, { date: string; signedAmount: number }[]>;
  untaggedAmbiguous: number;
}

const VALUED_TYPES = new Set(["real_estate", "retirement", "loan"]);
const LEDGER_TYPES = new Set(["checking", "savings", "credit"]);

interface TypeRule {
  sign: 1 | -1;
  type?: string;
  investmentType?: "buy" | "sell" | "dividend";
}

const TYPE_TABLE: Record<string, TypeRule> = {
  expense: { sign: -1, type: "expense" },
  income: { sign: 1, type: "income" },
  refund: { sign: 1 },
  "investment purchase": {
    sign: -1,
    type: "investment",
    investmentType: "buy",
  },
  "investment sale": { sign: 1, type: "investment", investmentType: "sell" },
  dividend: { sign: 1, type: "investment", investmentType: "dividend" },
};

/** One side of a row's money movement, on a Buxfer account. */
interface Leg {
  buxferAccountId: string;
  sign: 1 | -1;
}

interface Built {
  item: IngestItem;
  buxferId: string;
}

interface Ctx {
  accountMap: Map<string, string>;
  goaldyTypeOf: Map<string, string>;
  currencyOf: Map<string, string | null>;
  absent: Set<string>;
  tags: ReturnType<typeof tagPaths>;
  tagsMode: "keep" | "replace" | "none";
  out: MappedTransactions;
  built: Built[];
}

/** The legs of a row: a transfer has one per side, anything else its account. */
function legsOf(trx: BuxferTransaction): Leg[] {
  if (trx.type === "transfer") {
    const legs: Leg[] = [];
    if (trx.fromAccount) {
      legs.push({ buxferAccountId: String(trx.fromAccount.id), sign: -1 });
    }
    if (trx.toAccount) {
      legs.push({ buxferAccountId: String(trx.toAccount.id), sign: 1 });
    }
    return legs;
  }
  // Buxfer's legacy `settlement` row (positive amount, no from/to account) is
  // read as money leaving its account: a one-sided transfer out.
  if (trx.type === "settlement") {
    return [{ buxferAccountId: String(trx.accountId), sign: -1 }];
  }
  const sign = TYPE_TABLE[trx.type]?.sign ?? 1;
  return [{ buxferAccountId: String(trx.accountId), sign }];
}

/**
 * Record a withheld row. `withheld` counts legs, not rows: a two-sided
 * transfer yields one entry per mapped leg (same buxferId and reason, each leg
 * with its own account and sign) so every account's moved money is visible;
 * with no mapped leg there is a single entry with a null account.
 */
function withhold(
  ctx: Ctx,
  trx: BuxferTransaction,
  reason: string,
  legs: Leg[] = legsOf(trx),
): void {
  const mapped = legs.filter((l) => ctx.accountMap.has(l.buxferAccountId));
  const chosen = mapped.length > 0 ? mapped : legs.slice(0, 1);
  if (chosen.length === 0) chosen.push({ buxferAccountId: "", sign: 1 });
  for (const leg of chosen) {
    ctx.out.withheld.push({
      buxferId: String(trx.id),
      accountId: ctx.accountMap.get(leg.buxferAccountId) ?? null,
      reason,
      signedAmount: leg.sign * Math.abs(trx.amount) || 0,
    });
  }
}

/** Absent accounts (unknown to Buxfer) get their own reason. */
function unloadedReason(ctx: Ctx, legs: Leg[]): string {
  return legs.some((l) => ctx.absent.has(l.buxferAccountId))
    ? "account absent from Buxfer"
    : "account not loaded";
}

/** Why a row is not loaded before any mapping, or null to keep it. */
function classifyRow(trx: BuxferTransaction): string | null {
  if (trx.status !== "cleared" && trx.status !== "reconciled") return "pending";
  if (trx.isFutureDated === true) return "future-dated";
  if (trx.amount === 0) return "zero amount";
  if (
    trx.type !== "transfer" &&
    trx.type !== "settlement" &&
    TYPE_TABLE[trx.type] === undefined
  ) {
    return `unmapped type ${trx.type}`;
  }
  return null;
}

/** Fields shared by every item of a row; counts ambiguous tags once. */
function commonFields(ctx: Ctx, trx: BuxferTransaction) {
  const names = trx.tagNames ?? [];
  // moneyman joins `description | memo` for Buxfer; Buxfer rules retag the row
  // (the marker disappears) but the joined description stays, so split on the
  // separator alone, whatever the tags.
  const split = (trx.description ?? "").includes(" | ")
    ? moneymanJoinSplit(trx.description ?? "")
    : { description: trx.description ?? "", notes: null };
  if (ctx.tagsMode === "none") {
    return { description: split.description, notes: split.notes, tags: [] };
  }
  const found = pathsForTagNames(names, ctx.tags);
  if (found.ambiguous.length > 0) ctx.out.untaggedAmbiguous++;
  return {
    description: split.description,
    notes: split.notes,
    tags: found.paths,
  };
}

function record(
  ctx: Ctx,
  buxferAccountId: string,
  date: string,
  signedAmount: number,
): void {
  const goaldyId = ctx.accountMap.get(buxferAccountId);
  if (goaldyId === undefined) return;
  if (!VALUED_TYPES.has(ctx.goaldyTypeOf.get(goaldyId) ?? "")) return;
  const list = ctx.out.observations.get(goaldyId) ?? [];
  list.push({ date, signedAmount });
  ctx.out.observations.set(goaldyId, list);
}

function baseItem(
  trx: BuxferTransaction,
  goaldyId: string,
  currency: string,
  signedAmount: number,
  common: ReturnType<typeof commonFields>,
): IngestItem {
  const item: IngestItem = {
    account_id: goaldyId,
    date: trx.date,
    amount: signedAmount,
    description: common.description,
    currency,
    external_id: String(trx.id),
    source: "buxfer",
    status: "cleared",
  };
  if (common.notes !== null) item.notes = common.notes;
  if (common.tags.length > 0) item.tags = common.tags;
  return item;
}

function plainItem(ctx: Ctx, trx: BuxferTransaction, leg: Leg): void {
  const goaldyId = ctx.accountMap.get(leg.buxferAccountId);
  if (goaldyId === undefined) {
    return withhold(ctx, trx, unloadedReason(ctx, [leg]));
  }
  const currency = ctx.currencyOf.get(leg.buxferAccountId);
  if (!currency) return withhold(ctx, trx, "no currency");
  const rule = TYPE_TABLE[trx.type];
  const item = baseItem(
    trx,
    goaldyId,
    currency,
    leg.sign * Math.abs(trx.amount),
    commonFields(ctx, trx),
  );
  if (rule.type !== undefined) item.type = rule.type;
  if (rule.investmentType !== undefined) {
    item.investment_type = rule.investmentType;
  }
  ctx.built.push({ item, buxferId: String(trx.id) });
  record(ctx, leg.buxferAccountId, trx.date, item.amount);
}

function oneSidedTransfer(ctx: Ctx, trx: BuxferTransaction, leg: Leg): void {
  const goaldyId = ctx.accountMap.get(leg.buxferAccountId);
  if (goaldyId === undefined) {
    return withhold(ctx, trx, unloadedReason(ctx, [leg]), [leg]);
  }
  const signed = leg.sign * Math.abs(trx.amount);
  const goaldyType = ctx.goaldyTypeOf.get(goaldyId) ?? "";
  if (VALUED_TYPES.has(goaldyType)) {
    return record(ctx, leg.buxferAccountId, trx.date, signed);
  }
  const currency = ctx.currencyOf.get(leg.buxferAccountId);
  if (!currency) return withhold(ctx, trx, "no currency", [leg]);
  const adjustment =
    LEDGER_TYPES.has(goaldyType) && trx.description === "Opening balance"
      ? "opening"
      : LEDGER_TYPES.has(goaldyType) && trx.description === "Balance adjustment"
        ? "balance"
        : null;
  const common = adjustment
    ? { ...commonFields(ctx, trx), tags: [] }
    : commonFields(ctx, trx);
  const item = baseItem(trx, goaldyId, currency, signed, common);
  item.type = "transfer";
  if (adjustment) item.adjustmentKind = adjustment;
  ctx.built.push({ item, buxferId: String(trx.id) });
}

function twoSidedTransfer(ctx: Ctx, trx: BuxferTransaction, legs: Leg[]): void {
  const mapped = legs.filter((l) => ctx.accountMap.has(l.buxferAccountId));
  if (mapped.length === 0) {
    return withhold(ctx, trx, unloadedReason(ctx, legs));
  }
  const currencies = legs.map((l) => ctx.currencyOf.get(l.buxferAccountId));
  if (mapped.length === 2 && currencies.some((c) => !c)) {
    return withhold(ctx, trx, "no currency");
  }
  // Both currencies known (mapped or not) and different: Buxfer stores one
  // amount, in the from account's currency, and credits nothing to the
  // receiving side, so only the from leg is loaded, as a one-sided transfer;
  // the receiving account's balance/valuation step covers its side (spec §7).
  if (currencies[0] && currencies[1] && currencies[0] !== currencies[1]) {
    return oneSidedTransfer(ctx, trx, legs[0]);
  }
  const common = commonFields(ctx, trx);
  for (const leg of mapped) {
    const currency = ctx.currencyOf.get(leg.buxferAccountId);
    if (!currency) return withhold(ctx, trx, "no currency");
    const signed = leg.sign * Math.abs(trx.amount);
    const item = baseItem(
      trx,
      ctx.accountMap.get(leg.buxferAccountId)!,
      currency,
      signed,
      common,
    );
    item.type = "transfer";
    if (mapped.length === 2) item.transfer = { group: `buxfer:${trx.id}` };
    ctx.built.push({ item, buxferId: String(trx.id) });
    record(ctx, leg.buxferAccountId, trx.date, signed);
  }
}

function transferItems(ctx: Ctx, trx: BuxferTransaction): void {
  const legs = legsOf(trx);
  if (legs.length === 2) return twoSidedTransfer(ctx, trx, legs);
  if (legs.length === 1) return oneSidedTransfer(ctx, trx, legs[0]);
  withhold(ctx, trx, "account not loaded");
}

/** Chunk into batches; the legs of a transfer group stay together. */
function batchItems(items: IngestItem[], batchSize: number): IngestItem[][] {
  const units: IngestItem[][] = [];
  for (const item of items) {
    const last = units[units.length - 1];
    const group = item.transfer?.group;
    if (group && last && last[0].transfer?.group === group) last.push(item);
    else units.push([item]);
  }
  const batches: IngestItem[][] = [];
  let current: IngestItem[] = [];
  for (const unit of units) {
    if (current.length > 0 && current.length + unit.length > batchSize) {
      batches.push(current);
      current = [];
    }
    current.push(...unit);
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function mapTransactions(
  snapshot: Snapshot,
  accountMap: Map<string, string>,
  goaldyTypeOf: Map<string, string>,
  tags: ReturnType<typeof tagPaths>,
  opts: {
    batchSize: number;
    absentCurrency?: Map<string, string>;
    /** `none` sends no tags at all (Goaldy's rules tag the rows). */
    tagsMode?: "keep" | "replace" | "none";
  },
): MappedTransactions {
  const currencyOf = new Map(
    snapshot.accounts.map((a) => [
      String(a.id),
      a.currency ?? a.details?.currency ?? null,
    ]),
  );
  const known = new Set(snapshot.accounts.map((a) => String(a.id)));
  const absent = new Set(
    absentAccounts(snapshot)
      .map((a) => a.id)
      .filter((id) => !known.has(id)),
  );
  for (const [id, currency] of opts.absentCurrency ?? []) {
    currencyOf.set(id, currency);
  }
  const out: MappedTransactions = {
    batches: [],
    withheld: [],
    observations: new Map(),
    untaggedAmbiguous: 0,
  };
  const ctx: Ctx = {
    accountMap,
    goaldyTypeOf,
    currencyOf,
    absent,
    tags,
    tagsMode: opts.tagsMode ?? "replace",
    out,
    built: [],
  };
  const rows = [...snapshot.transactions].sort(
    (a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id),
  );
  for (const trx of rows) {
    const reason = classifyRow(trx);
    if (reason !== null) {
      withhold(ctx, trx, reason);
    } else if (trx.type === "transfer") {
      transferItems(ctx, trx);
    } else if (trx.type === "settlement") {
      oneSidedTransfer(ctx, trx, legsOf(trx)[0]);
    } else {
      plainItem(ctx, trx, legsOf(trx)[0]);
    }
  }
  out.batches = batchItems(
    ctx.built.map((b) => b.item),
    opts.batchSize,
  );
  return out;
}
