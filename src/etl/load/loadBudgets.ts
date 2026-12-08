import { GoaldyApi } from "../goaldy/api";
import { MappedBudget, SkippedBudget } from "../map/budgets";
import { LoadReport } from "./report";

export async function loadBudgets(
  api: GoaldyApi,
  mapped: { set: MappedBudget[]; skipped: SkippedBudget[] },
): Promise<LoadReport["budgets"]> {
  let set = 0;
  let unchanged = 0;
  for (const b of mapped.set) {
    const cur = await api.getBudget(b.tagId);
    if (
      cur !== null &&
      cur.amount === b.amount &&
      cur.currency === b.currency &&
      cur.period === b.period &&
      cur.type === b.type
    ) {
      unchanged++;
      continue;
    }
    await api.putBudget(b.tagId, {
      amount: b.amount,
      currency: b.currency,
      period: b.period,
      type: b.type,
    });
    set++;
  }
  return { set, unchanged, skipped: mapped.skipped };
}
