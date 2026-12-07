import { Snapshot } from "../snapshot";
import { MappedTransactions } from "./transactions";

const VALUED_TYPES = new Set(["real_estate", "retirement", "loan"]);
/** Withheld rows that never moved a settled balance. */
const NOT_SETTLED = new Set(["pending", "future-dated", "zero amount"]);

const round2 = (x: number) => Math.round(x * 100) / 100 + 0; // + 0 turns -0 into 0

/**
 * Walk backwards from the current balance: the value at the end of day d is
 * balanceNow minus the rows dated after d. One point per distinct day,
 * ascending, plus the pulledAt point unless the last day already is it.
 */
export function valuationSeries(
  balanceNow: number,
  rows: { date: string; signedAmount: number }[],
  pulledAtDate: string,
): { asOfDate: string; value: number }[] {
  const perDay = new Map<string, number>();
  for (const r of rows) {
    perDay.set(r.date, (perDay.get(r.date) ?? 0) + r.signedAmount);
  }
  const days = [...perDay.keys()].sort();
  const points: { asOfDate: string; value: number }[] = [];
  let after = 0; // sum of rows dated after the current day
  for (let i = days.length - 1; i >= 0; i--) {
    points.push({ asOfDate: days[i], value: round2(balanceNow - after) });
    after += perDay.get(days[i])!;
  }
  points.reverse();
  if (
    points.length === 0 ||
    points[points.length - 1].asOfDate !== pulledAtDate
  ) {
    points.push({ asOfDate: pulledAtDate, value: round2(balanceNow) });
  }
  return points;
}

/** Balance as of the loaded set: Buxfer's balance minus money not loaded. */
export function ledgerFigure(
  balanceNow: number,
  withheldSigned: number[],
): number {
  return round2(balanceNow - withheldSigned.reduce((s, x) => s + x, 0));
}

export interface BalancePlan {
  valuations: {
    goaldyId: string;
    rows: { asOfDate: string; value: number }[];
  }[];
  balances: {
    goaldyId: string;
    asOfDate: string;
    value: number;
    buxferBalance: number;
    withheldSum: number;
  }[];
  skipped: { goaldyId: string; reason: string }[];
}

export function balancePlan(
  snapshot: Snapshot,
  accountMap: Map<string, string>,
  goaldyTypeOf: Map<string, string>,
  mapped: MappedTransactions,
): BalancePlan {
  const pulledAtDate = snapshot.manifest.pulledAt.slice(0, 10);
  const dateOf = new Map(
    (snapshot.transactions ?? []).map((t) => [String(t.id), t.date]),
  );
  const plan: BalancePlan = { valuations: [], balances: [], skipped: [] };

  for (const account of snapshot.accounts) {
    const goaldyId = accountMap.get(String(account.id));
    if (goaldyId === undefined) continue;
    const balance = account.balance;
    if (typeof balance !== "number" || !Number.isFinite(balance)) {
      plan.skipped.push({
        goaldyId,
        reason: "balance is not a finite number",
      });
      continue;
    }
    const withheld = mapped.withheld.filter((w) => w.accountId === goaldyId);

    if (VALUED_TYPES.has(goaldyTypeOf.get(goaldyId) ?? "")) {
      const rows = [...(mapped.observations.get(goaldyId) ?? [])];
      for (const w of withheld) {
        if (NOT_SETTLED.has(w.reason)) continue;
        const date = dateOf.get(w.buxferId);
        if (date !== undefined)
          rows.push({ date, signedAmount: w.signedAmount });
      }
      plan.valuations.push({
        goaldyId,
        rows: valuationSeries(balance, rows, pulledAtDate),
      });
    } else {
      const withheldSum = round2(
        withheld.reduce((s, w) => s + w.signedAmount, 0),
      );
      plan.balances.push({
        goaldyId,
        asOfDate: pulledAtDate,
        value: ledgerFigure(
          balance,
          withheld.map((w) => w.signedAmount),
        ),
        buxferBalance: balance,
        withheldSum,
      });
    }
  }
  return plan;
}
