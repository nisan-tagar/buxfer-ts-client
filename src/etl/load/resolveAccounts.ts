import { GoaldyApi } from "../goaldy/api";
import { AccountAction, accountMapOf } from "../map/accounts";
import { LoadReport } from "./report";

export class RefusalError extends Error {
  constructor(public refused: { buxferId: string; reason: string }[]) {
    super(
      `account plan refused: ${refused.map((r) => `${r.buxferId}: ${r.reason}`).join("; ")}`,
    );
    this.name = "RefusalError";
  }
}

export function refusalsOf(
  actions: AccountAction[],
): { buxferId: string; reason: string }[] {
  return actions.flatMap((a) =>
    a.kind === "refuse" ? [{ buxferId: a.buxferId, reason: a.reason }] : [],
  );
}

/** Executes the plan; any `refuse` action aborts before the first write. */
export async function executeAccountPlan(
  api: GoaldyApi,
  actions: AccountAction[],
): Promise<{ map: Map<string, string>; report: LoadReport["accounts"] }> {
  const refused = refusalsOf(actions);
  if (refused.length > 0) throw new RefusalError(refused);

  const report: LoadReport["accounts"] = {
    matchedByNumber: 0,
    matchedByName: 0,
    matchedByOverride: 0,
    created: 0,
    skipped: 0,
    refused: [],
    absent: actions.flatMap((a) =>
      a.kind === "absent"
        ? [{ buxferId: a.buxferId, name: a.name, rows: a.rows }]
        : [],
    ),
    warnings: actions.flatMap((a) =>
      "warning" in a && a.warning !== undefined ? [a.warning] : [],
    ),
  };
  const created = new Map<string, string>();
  for (const a of actions) {
    switch (a.kind) {
      case "matched-by-number":
        report.matchedByNumber++;
        break;
      case "matched-by-name":
        report.matchedByName++;
        break;
      case "matched-by-override":
        report.matchedByOverride++;
        break;
      case "create": {
        const acc = await api.createAccount(a.account);
        if (a.archived) await api.archiveAccount(acc.id);
        created.set(a.buxferId, acc.id);
        report.created++;
        continue;
      }
      case "skip":
        report.skipped++;
        continue;
      case "refuse":
      case "absent":
        continue;
    }
    if (a.patchNumber !== undefined) {
      await api.patchAccount(a.goaldyId, { accountNumber: a.patchNumber });
    }
  }
  return { map: accountMapOf(actions, created), report };
}
