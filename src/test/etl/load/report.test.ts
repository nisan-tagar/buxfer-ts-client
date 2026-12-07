import { promises as fs } from "fs";
import * as os from "os";
import * as path from "path";
import {
  LoadReport,
  renderReport,
  writeReport,
} from "../../../etl/load/report";

const report: LoadReport = {
  accounts: {
    matchedByNumber: 1,
    matchedByName: 2,
    matchedByOverride: 12,
    created: 3,
    skipped: 4,
    refused: [{ buxferId: "77", reason: "bad type" }],
    warnings: ["duplicate account number 4821 ignored for 78"],
    absent: [{ buxferId: "7", name: "Old Name", rows: 3 }],
  },
  tags: { created: 5 },
  transactions: {
    created: 6,
    skipped: 7,
    errors: [{ index: 8, message: "boom" }],
    warnings: 9,
    toReconcile: 10,
    withheld: { "no-account": 2 },
    untaggedAmbiguous: 11,
  },
  transfers: {
    hintedLinked: 12,
    alreadyLinked: 13,
    unresolved: [{ group: "g", reason: "reconciled" }],
    matcherToReview: 14,
  },
  balances: [
    {
      goaldyId: "acc_1",
      basis: "ledger",
      outcome: "opening",
      delta: 5,
      buxferBalance: 5,
      withheldSum: 0,
    },
  ],
  valuations: [{ goaldyId: "acc_2", created: 1, updated: 2, unchanged: 3 }],
  budgets: {
    set: 15,
    unchanged: 16,
    skipped: [{ buxferId: "b", reason: "r" }],
  },
};

describe("report", () => {
  it("renders every section with counts, without ANSI", () => {
    const s = renderReport(report);
    expect(s).toContain("matched by override: 12");
    for (const h of [
      "Accounts",
      "Tags",
      "Transactions",
      "Transfers",
      "Balances",
      "Valuations",
      "Budgets",
    ]) {
      expect(s).toContain(h);
    }
    for (const frag of [
      "matched by number: 1",
      "created: 3",
      "77: bad type",
      'absent from Buxfer: 7 "Old Name" (3 rows) — add it to config.etl.jsonc as "skip", { goaldyAccountId } or { create: { type, currency } }',
      "warning: duplicate account number 4821 ignored for 78",
      "created: 5",
      "#8: boom",
      "no-account: 2",
      "hinted linked: 12",
      "g: reconciled",
      "matcher to review: 14",
      "acc_1 [ledger] opening delta 5",
      "created 1, updated 2, unchanged 3",
      "set: 15",
      "b: r",
    ]) {
      expect(s).toContain(frag);
    }
    expect(s).not.toMatch(/\u001b/);
  });
  it("writes report.json", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rep-"));
    await writeReport(dir, report);
    expect(
      JSON.parse(await fs.readFile(path.join(dir, "report.json"), "utf8")),
    ).toEqual(report);
  });
});
