import { GoaldyApi } from "../goaldy/api";
import { BalancePlan } from "../map/balances";
import { LoadReport } from "./report";

const CHUNK = 500;

export async function loadBalances(
  api: GoaldyApi,
  plan: Pick<BalancePlan, "valuations" | "balances">,
): Promise<{
  balances: LoadReport["balances"];
  valuations: LoadReport["valuations"];
}> {
  const valuations: LoadReport["valuations"] = [];
  for (const v of plan.valuations) {
    const sum = { goaldyId: v.goaldyId, created: 0, updated: 0, unchanged: 0 };
    for (let i = 0; i < v.rows.length; i += CHUNK) {
      const r = await api.putValuations(v.goaldyId, v.rows.slice(i, i + CHUNK));
      sum.created += r.created;
      sum.updated += r.updated;
      sum.unchanged += r.unchanged;
    }
    valuations.push(sum);
  }
  const balances: LoadReport["balances"] = [];
  for (const b of plan.balances) {
    const r = await api.putBalance(b.goaldyId, {
      asOfDate: b.asOfDate,
      value: b.value,
      method: "auto",
      source: "scraper",
    });
    const base = {
      goaldyId: b.goaldyId,
      buxferBalance: b.buxferBalance,
      withheldSum: b.withheldSum,
    };
    if (r.basis === "ledger") {
      balances.push({
        ...base,
        basis: "ledger",
        outcome: r.delta === 0 ? "unchanged" : r.method,
        delta: r.delta,
      });
    } else {
      balances.push({ ...base, basis: "valuation", outcome: r.outcome });
    }
  }
  return { balances, valuations };
}
