import { promises as fs } from "fs";
import * as path from "path";

export interface LoadReport {
  accounts: {
    matchedByNumber: number;
    matchedByName: number;
    matchedByOverride: number;
    created: number;
    skipped: number;
    refused: { buxferId: string; reason: string }[];
    warnings: string[];
    absent: { buxferId: string; name: string | null; rows: number }[];
  };
  tags: { created: number };
  transactions: {
    created: number;
    skipped: number;
    errors: { index: number; message: string }[];
    warnings: number;
    toReconcile: number;
    withheld: Record<string, number>;
    untaggedAmbiguous: number;
  };
  transfers: {
    hintedLinked: number;
    alreadyLinked: number;
    unresolved: { group: string; reason: string }[];
    matcherToReview: number;
  };
  balances: {
    goaldyId: string;
    basis: "ledger" | "valuation";
    outcome: string;
    delta?: number;
    buxferBalance: number;
    withheldSum: number;
  }[];
  valuations: {
    goaldyId: string;
    created: number;
    updated: number;
    unchanged: number;
    dropped?: number;
    rejected?: string;
  }[];
  budgets: {
    set: number;
    unchanged: number;
    skipped: { buxferId: string; reason: string }[];
  };
}

export function renderReport(r: LoadReport): string {
  const a = r.accounts;
  const t = r.transactions;
  const x = r.transfers;
  const lines: string[] = [];
  lines.push(
    "Accounts",
    `  matched by number: ${a.matchedByNumber}`,
    `  matched by name: ${a.matchedByName}`,
    `  matched by override: ${a.matchedByOverride}`,
    `  created: ${a.created}`,
    `  skipped: ${a.skipped}`,
    `  refused: ${a.refused.length}`,
  );
  for (const f of a.refused) lines.push(`    ${f.buxferId}: ${f.reason}`);
  for (const x of a.absent) {
    lines.push(
      `  absent from Buxfer: ${x.buxferId} "${x.name ?? ""}" (${x.rows} rows) — add it to config.etl.jsonc as "skip", { goaldyAccountId } or { create: { type, currency } }`,
    );
  }
  for (const w of a.warnings) lines.push(`  warning: ${w}`);
  lines.push("", "Tags", `  created: ${r.tags.created}`);
  lines.push(
    "",
    "Transactions",
    `  created: ${t.created}`,
    `  skipped (already present): ${t.skipped}`,
    `  errors: ${t.errors.length}`,
  );
  for (const e of t.errors) lines.push(`    #${e.index}: ${e.message}`);
  lines.push(
    `  warnings: ${t.warnings}`,
    `  to reconcile: ${t.toReconcile}`,
    `  untagged ambiguous: ${t.untaggedAmbiguous}`,
  );
  const withheld = Object.entries(t.withheld);
  lines.push(`  withheld: ${withheld.reduce((s, [, n]) => s + n, 0)}`);
  for (const [reason, n] of withheld) lines.push(`    ${reason}: ${n}`);
  lines.push(
    "",
    "Transfers",
    `  hinted linked: ${x.hintedLinked}`,
    `  already linked: ${x.alreadyLinked}`,
    `  unresolved: ${x.unresolved.length}`,
  );
  for (const u of x.unresolved) lines.push(`    ${u.group}: ${u.reason}`);
  lines.push(`  matcher to review: ${x.matcherToReview}`);
  lines.push("", `Balances: ${r.balances.length}`);
  for (const b of r.balances) {
    lines.push(
      `  ${b.goaldyId} [${b.basis}] ${b.outcome}` +
        (b.delta !== undefined ? ` delta ${b.delta}` : "") +
        ` (buxfer ${b.buxferBalance}, withheld ${b.withheldSum})`,
    );
  }
  lines.push("", `Valuations: ${r.valuations.length}`);
  for (const v of r.valuations) {
    lines.push(
      `  ${v.goaldyId}: created ${v.created}, updated ${v.updated}, unchanged ${v.unchanged}` +
        (v.dropped ? `, dropped ${v.dropped} negative` : "") +
        (v.rejected !== undefined ? `, REJECTED: ${v.rejected}` : ""),
    );
  }
  lines.push(
    "",
    "Budgets",
    `  set: ${r.budgets.set}`,
    `  unchanged: ${r.budgets.unchanged}`,
    `  skipped: ${r.budgets.skipped.length}`,
  );
  for (const s of r.budgets.skipped)
    lines.push(`    ${s.buxferId}: ${s.reason}`);
  return lines.join("\n") + "\n";
}

export async function writeReport(dir: string, r: LoadReport): Promise<void> {
  await fs.writeFile(
    path.join(dir, "report.json"),
    JSON.stringify(r, null, 2) + "\n",
  );
}
