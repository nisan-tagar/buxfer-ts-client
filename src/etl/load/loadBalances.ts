import { GoaldyHttpError } from "../goaldy/client";
import { GoaldyApi } from "../goaldy/api";
import { BalancePlan } from "../map/balances";
import { LoadReport } from "./report";

const CHUNK = 500;
/** Goaldy rejects a negative asset value; loans are normalised server-side. */
const ASSET_TYPES = new Set(["investment", "retirement", "real_estate"]);

/** A validation rejection (HTTP 400) is reported; anything else propagates. */
function rejection(e: unknown): string | undefined {
  if (!(e instanceof GoaldyHttpError) || e.status !== 400) return undefined;
  const body = e.body as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : e.message;
}

export async function loadBalances(
  api: GoaldyApi,
  plan: Pick<BalancePlan, "valuations" | "balances">,
): Promise<{
  balances: LoadReport["balances"];
  valuations: LoadReport["valuations"];
}> {
  const valuations: LoadReport["valuations"] = [];
  for (const v of plan.valuations) {
    const sum: LoadReport["valuations"][number] = {
      goaldyId: v.goaldyId,
      created: 0,
      updated: 0,
      unchanged: 0,
    };
    const rows = ASSET_TYPES.has(v.type)
      ? v.rows.filter((r) => r.value >= 0)
      : v.rows;
    if (rows.length < v.rows.length) sum.dropped = v.rows.length - rows.length;
    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const r = await api.putValuations(v.goaldyId, rows.slice(i, i + CHUNK));
        sum.created += r.created;
        sum.updated += r.updated;
        sum.unchanged += r.unchanged;
      }
    } catch (e) {
      const msg = rejection(e);
      if (msg === undefined) throw e;
      sum.rejected = msg;
    }
    valuations.push(sum);
  }
  const balances: LoadReport["balances"] = [];
  for (const b of plan.balances) {
    const base = {
      goaldyId: b.goaldyId,
      buxferBalance: b.buxferBalance,
      withheldSum: b.withheldSum,
    };
    let r;
    try {
      r = await api.putBalance(b.goaldyId, {
        asOfDate: b.asOfDate,
        value: b.value,
        method: "auto",
        source: "scraper",
      });
    } catch (e) {
      const msg = rejection(e);
      if (msg === undefined) throw e;
      balances.push({
        ...base,
        basis: "ledger",
        outcome: `rejected: ${msg}`,
      });
      continue;
    }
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
