import { readFileSync } from "fs";
import { join } from "path";
import {
  balancePlan,
  ledgerFigure,
  valuationSeries,
} from "../../../etl/map/balances";
import {
  MappedTransactions,
  mapTransactions,
} from "../../../etl/map/transactions";
import { tagPaths } from "../../../etl/map/tags";
import { Snapshot } from "../../../etl/snapshot";

describe("valuationSeries", () => {
  it("reconstructs end-of-day values and appends the pulledAt point", () => {
    const rows = [
      { date: "2024-03-01", signedAmount: 50 },
      { date: "2024-01-01", signedAmount: 100 },
      { date: "2024-01-01", signedAmount: -20 },
      { date: "2024-02-01", signedAmount: 10 },
    ];
    expect(valuationSeries(200, rows, "2024-06-01")).toEqual([
      { asOfDate: "2024-01-01", value: 140 },
      { asOfDate: "2024-02-01", value: 150 },
      { asOfDate: "2024-03-01", value: 200 },
      { asOfDate: "2024-06-01", value: 200 },
    ]);
  });

  it("collapses same-day rows to one point", () => {
    const rows = [
      { date: "2024-01-01", signedAmount: 5 },
      { date: "2024-01-01", signedAmount: 5 },
    ];
    expect(valuationSeries(10, rows, "2024-01-01")).toEqual([
      { asOfDate: "2024-01-01", value: 10 },
    ]);
  });

  it("does not duplicate the pulledAt point and handles empty rows", () => {
    expect(
      valuationSeries(
        7,
        [{ date: "2024-02-02", signedAmount: 1 }],
        "2024-02-02",
      ),
    ).toEqual([{ asOfDate: "2024-02-02", value: 7 }]);
    expect(valuationSeries(7, [], "2024-02-02")).toEqual([
      { asOfDate: "2024-02-02", value: 7 },
    ]);
  });

  it("rounds away float drift", () => {
    const rows = [
      { date: "2024-01-01", signedAmount: 0.1 },
      { date: "2024-01-02", signedAmount: 0.2 },
    ];
    const s = valuationSeries(0.3, rows, "2024-01-03");
    expect(s[0]).toEqual({ asOfDate: "2024-01-01", value: 0.1 });
    expect(s[1]).toEqual({ asOfDate: "2024-01-02", value: 0.3 });
  });
});

describe("valuationSeries with a plain row", () => {
  it("includes an income row beside an inflow", () => {
    expect(
      valuationSeries(
        1100,
        [
          { date: "2024-01-01", signedAmount: 1000 },
          { date: "2024-06-01", signedAmount: 100 },
        ],
        "2024-12-01",
      ),
    ).toEqual([
      { asOfDate: "2024-01-01", value: 1000 },
      { asOfDate: "2024-06-01", value: 1100 },
      { asOfDate: "2024-12-01", value: 1100 },
    ]);
  });
});

describe("ledgerFigure", () => {
  it("is Buxfer's balance, whatever was withheld", () => {
    expect(ledgerFigure(100)).toBe(100);
    expect(ledgerFigure(-500.004)).toBe(-500);
  });
});

const dir = join(__dirname, "../../fixtures/snapshot");
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const snapshot = {
  manifest: read("manifest.json"),
  accounts: read("accounts.json"),
  tags: read("tags.json"),
  transactions: read("transactions.json"),
  rules: read("rules.json"),
  budgets: read("budgets.json"),
} as Snapshot;
const goaldyTypes: Record<string, string> = {
  "1001": "checking",
  "1002": "savings",
  "1003": "credit",
  "1004": "investment",
  "1005": "loan",
  "1006": "real_estate",
  "1007": "retirement",
};
const accountMap = new Map(
  Object.keys(goaldyTypes).map((id) => [id, `g${id}`]),
);
const typeOf = new Map(
  Object.entries(goaldyTypes).map(([id, t]) => [`g${id}`, t]),
);
const mapped = mapTransactions(
  snapshot,
  accountMap,
  typeOf,
  tagPaths(snapshot.tags),
  {
    batchSize: 1000,
  },
);

describe("balancePlan", () => {
  it("splits valued accounts from ledger-style ones on the fixture", () => {
    const plan = balancePlan(snapshot, accountMap, typeOf, mapped);
    expect(plan.valuations.map((v) => v.goaldyId).sort()).toEqual([
      "g1005",
      "g1006",
      "g1007",
    ]);
    for (const v of plan.valuations)
      expect(v.rows.length).toBeGreaterThanOrEqual(2);
    expect(plan.balances.map((b) => b.goaldyId).sort()).toEqual([
      "g1001",
      "g1002",
      "g1003",
      "g1004",
    ]);
    const checking = plan.balances.find((b) => b.goaldyId === "g1001")!;
    const expected = mapped.withheld
      .filter((w) => w.accountId === "g1001")
      .reduce((s, w) => s + w.signedAmount, 0);
    expect(checking.withheldSum).toBeCloseTo(expected, 2);
    expect(checking.asOfDate).toBe(snapshot.manifest.pulledAt.slice(0, 10));
    expect(plan.skipped).toEqual([]);
    for (const b of plan.balances) expect(b.value).toBe(b.buxferBalance);
  });

  it("keeps a negative early point of an asset series and carries the type", () => {
    const snap = {
      manifest: { pulledAt: "2024-06-01T00:00:00Z" },
      accounts: [{ id: "9", balance: 100 }],
    } as unknown as Snapshot;
    const m: MappedTransactions = {
      batches: [],
      withheld: [],
      observations: new Map([
        [
          "gx",
          [
            { date: "2024-02-01", signedAmount: 10 },
            { date: "2024-03-01", signedAmount: 150 },
          ],
        ],
      ]),
      untaggedAmbiguous: 0,
    };
    const plan = balancePlan(
      snap,
      new Map([["9", "gx"]]),
      new Map([["gx", "real_estate"]]),
      m,
    );
    expect(plan.valuations[0].type).toBe("real_estate");
    expect(plan.valuations[0].rows[0]).toEqual({
      asOfDate: "2024-02-01",
      value: -50,
    });
  });

  it("feeds settled withheld rows into a valued series but not pending ones", () => {
    const snap = {
      manifest: { pulledAt: "2024-06-01T00:00:00Z" },
      accounts: [{ id: "9", balance: 1000 }],
      transactions: [
        { id: "a", date: "2024-03-01" },
        { id: "b", date: "2024-04-01" },
      ],
    } as unknown as Snapshot;
    const m: MappedTransactions = {
      batches: [],
      withheld: [
        {
          buxferId: "a",
          accountId: "gx",
          reason: "cross-currency transfer",
          signedAmount: 100,
        },
        { buxferId: "b", accountId: "gx", reason: "pending", signedAmount: 7 },
        {
          buxferId: "c",
          accountId: "gx",
          reason: "future-dated",
          signedAmount: 7,
        },
        {
          buxferId: "d",
          accountId: "gx",
          reason: "zero amount",
          signedAmount: 0,
        },
      ],
      observations: new Map([
        ["gx", [{ date: "2024-02-01", signedAmount: 50 }]],
      ]),
      untaggedAmbiguous: 0,
    };
    const plan = balancePlan(
      snap,
      new Map([["9", "gx"]]),
      new Map([["gx", "loan"]]),
      m,
    );
    expect(plan.valuations[0].rows).toEqual([
      { asOfDate: "2024-02-01", value: 900 },
      { asOfDate: "2024-03-01", value: 1000 },
      { asOfDate: "2024-06-01", value: 1000 },
    ]);
  });

  it("skips accounts without a finite balance", () => {
    const snap = {
      manifest: { pulledAt: "2024-06-01T00:00:00Z" },
      accounts: [{ id: "9", balance: NaN }],
    } as unknown as Snapshot;
    const m = {
      batches: [],
      withheld: [],
      observations: new Map(),
      untaggedAmbiguous: 0,
    };
    const plan = balancePlan(
      snap,
      new Map([["9", "gx"]]),
      new Map([["gx", "checking"]]),
      m,
    );
    expect(plan.skipped).toEqual([
      { goaldyId: "gx", reason: "balance is not a finite number" },
    ]);
    expect(plan.balances).toEqual([]);
  });
});
