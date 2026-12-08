import { readFileSync } from "fs";
import { join } from "path";
import { IngestItem } from "../../../etl/goaldy/api";
import { mapTransactions } from "../../../etl/map/transactions";
import { planAccounts, accountMapOf } from "../../../etl/map/accounts";
import { tagPaths } from "../../../etl/map/tags";
import { Snapshot } from "../../../etl/snapshot";
import { BuxferTransaction } from "../../../interface";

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
const fullMap = () =>
  new Map(Object.keys(goaldyTypes).map((id) => [id, `g${id}`]));
const typeOf = new Map(
  Object.entries(goaldyTypes).map(([id, t]) => [`g${id}`, t]),
);
const tags = tagPaths(snapshot.tags);

const run = (map = fullMap(), batchSize = 1000, snap: Snapshot = snapshot) =>
  mapTransactions(snap, map, typeOf, tags, { batchSize });
const items = (r: ReturnType<typeof run>) => r.batches.flat();
const byExt = (r: ReturnType<typeof run>, id: number): IngestItem[] =>
  items(r).filter((i) => i.external_id === String(id));
const withheldFor = (r: ReturnType<typeof run>, id: number) =>
  r.withheld.filter((w) => w.buxferId === String(id));

describe("mapTransactions", () => {
  const r = run();

  it("maps expense, income and refund with signs and common fields", () => {
    expect(byExt(r, 5004)).toEqual([
      {
        account_id: "g1002",
        date: "2024-01-09",
        amount: -1771.64,
        description: "quartz kiosk",
        currency: "ILS",
        type: "expense",
        external_id: "5004",
        source: "buxfer",
        status: "cleared",
      },
    ]);
    expect(byExt(r, 5008)[0]).toMatchObject({
      type: "income",
      amount: 1658.87,
    });
    const refund = byExt(r, 5016)[0];
    expect(refund.amount).toBe(2318.54);
    expect("type" in refund).toBe(false);
    expect(refund.tags).toEqual(["Living / Food / Dining"]);
  });

  it("maps investment types", () => {
    expect(byExt(r, 5015)[0]).toMatchObject({
      type: "investment",
      investment_type: "buy",
      amount: -1889.06,
      currency: "USD",
      account_id: "g1004",
    });
    expect(byExt(r, 5025)[0]).toMatchObject({
      type: "investment",
      investment_type: "sell",
      amount: 4416.19,
    });
    expect(byExt(r, 5028)[0]).toMatchObject({
      type: "investment",
      investment_type: "dividend",
      amount: 1699.36,
    });
  });

  it("turns reconciled into cleared", () => {
    expect(byExt(r, 5007)[0].status).toBe("cleared");
  });

  it("withholds pending, future-dated, zero and unmapped types", () => {
    expect(withheldFor(r, 5020)).toEqual([
      {
        buxferId: "5020",
        accountId: "g1001",
        reason: "pending",
        signedAmount: -1678.77,
      },
    ]);
    expect(withheldFor(r, 5061)[0]).toMatchObject({
      reason: "future-dated",
      signedAmount: -3756.97,
    });
    expect(withheldFor(r, 5021)[0]).toMatchObject({
      reason: "zero amount",
      signedAmount: 0,
    });
    expect(withheldFor(r, 5017)).toEqual([
      {
        buxferId: "5017",
        accountId: "g1003",
        reason: "unmapped type sharedBill",
        signedAmount: 878.57,
      },
    ]);
    for (const id of [5020, 5061, 5021, 5017]) {
      expect(byExt(r, id)).toEqual([]);
    }
  });

  it("splits a moneyman description and drops the marker tag", () => {
    const i = byExt(r, 5022)[0];
    expect(i.description).toBe("juniper studio");
    expect(i.notes).toBe("tangerine club");
    expect(i.tags).toBeUndefined();
  });

  describe("joined descriptions", () => {
    const row = (description: string, tagNames: string[]) =>
      ({
        id: 9200,
        date: "2024-02-01",
        accountId: 1001,
        description,
        amount: 10,
        type: "expense",
        status: "cleared",
        tags: "",
        tagNames,
      }) as unknown as BuxferTransaction;
    const one = (description: string, tagNames: string[]) =>
      byExt(
        run(fullMap(), 1000, {
          ...snapshot,
          transactions: [row(description, tagNames)],
        }),
        9200,
      )[0];

    it("splits a row with real tags and no marker, keeping its tags", () => {
      const i = one("Grocer | receipt 123", ["Living / Food / Dining"]);
      expect(i.description).toBe("Grocer");
      expect(i.notes).toBe("receipt 123");
      expect(i.tags).toEqual(["Living / Food / Dining"]);
    });

    it("still splits a marker-tagged row", () => {
      const i = one("Grocer | receipt 123", ["added-by-moneyman-etl"]);
      expect(i.description).toBe("Grocer");
      expect(i.notes).toBe("receipt 123");
      expect(i.tags).toBeUndefined();
    });

    it("leaves a description without a separator unchanged, with no notes key", () => {
      const i = one("Grocer|receipt", ["Living / Food / Dining"]);
      expect(i.description).toBe("Grocer|receipt");
      expect("notes" in i).toBe(false);
    });

    it("writes no notes key when the right side is empty", () => {
      const i = one("Grocer | ", []);
      expect(i.description).toBe("Grocer");
      expect("notes" in i).toBe(false);
    });

    it("keeps the whole description when the left side is empty", () => {
      const i = one(" | x", []);
      expect(i.description).toBe("| x");
      expect("notes" in i).toBe(false);
    });

    it("splits at the first separator only", () => {
      const i = one("Grocer | a | b", []);
      expect(i.description).toBe("Grocer");
      expect(i.notes).toBe("a | b");
    });
  });

  it("tags the Fees row by its full-path name, once", () => {
    const i = byExt(r, 5019)[0];
    expect(i.tags).toEqual(["Living / Bills / Fees"]);
    expect(r.untaggedAmbiguous).toBe(0);
  });

  it("loads a row untagged and counts it once when its tag name is ambiguous", () => {
    const dup = tagPaths([
      {
        id: 1,
        name: "Living / Bills / Fees",
        parentId: -1,
        relativeName: "Fees",
      },
      {
        id: 2,
        name: "Living / Bills / Fees",
        parentId: -1,
        relativeName: "Fees",
      },
    ]);
    const res = mapTransactions(snapshot, fullMap(), typeOf, dup, {
      batchSize: 1000,
    });
    expect(
      items(res).find((i) => i.external_id === "5019")?.tags,
    ).toBeUndefined();
    expect(res.untaggedAmbiguous).toBe(1);
  });

  it("places rows of a numeric-id account mapped from planAccounts", () => {
    const actions = planAccounts(snapshot.accounts, [], {});
    const accountMap = accountMapOf(
      actions,
      new Map(actions.map((a) => [a.buxferId, `g${a.buxferId}`])),
    );
    expect(typeof snapshot.accounts[0].id).toBe("number");
    const res = run(accountMap);
    expect(
      res.withheld.filter((w) => w.reason === "account not loaded"),
    ).toEqual([]);
    expect(byExt(res, 5004)[0].account_id).toBe("g1002");
  });

  it("emits both legs of a two-sided transfer in one group", () => {
    const legs = byExt(r, 5009);
    expect(legs).toHaveLength(2);
    expect(legs.map((l) => [l.account_id, l.amount])).toEqual([
      ["g1001", -451.78],
      ["g1002", 451.78],
    ]);
    for (const l of legs) {
      expect(l.type).toBe("transfer");
      expect(l.transfer).toEqual({ group: "buxfer:5009" });
      expect(l.description).toBe("saving up");
    }
  });

  it("loads a cross-currency transfer as its from-side leg only", () => {
    const items = byExt(r, 5013);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      account_id: "g1001",
      amount: -3963.71,
      currency: "ILS",
      type: "transfer",
    });
    expect(items[0].transfer).toBeUndefined();
    expect(withheldFor(r, 5013)).toEqual([]);
    expect(
      [...r.observations.values()]
        .flat()
        .some((o) => o.signedAmount === 3963.71),
    ).toBe(false);
  });

  describe("withheld two-sided transfers", () => {
    const row = {
      id: 9100,
      status: "pending",
      description: "p",
      amount: 50,
      date: "2024-12-20",
      type: "transfer",
      isFutureDated: false,
      fromAccount: { id: 1001, name: "a" },
      toAccount: { id: 1002, name: "b" },
      tags: "",
      tagNames: [],
    } as unknown as BuxferTransaction;
    const only = (map: Map<string, string>) =>
      run(map, 1000, { ...snapshot, transactions: [row] }).withheld;

    it("records one entry per mapped leg with opposite signs", () => {
      expect(only(fullMap())).toEqual([
        {
          buxferId: "9100",
          accountId: "g1001",
          reason: "pending",
          signedAmount: -50,
        },
        {
          buxferId: "9100",
          accountId: "g1002",
          reason: "pending",
          signedAmount: 50,
        },
      ]);
    });

    it("records one entry when only the to side is mapped", () => {
      const map = fullMap();
      map.delete("1001");
      expect(only(map)).toEqual([
        {
          buxferId: "9100",
          accountId: "g1002",
          reason: "pending",
          signedAmount: 50,
        },
      ]);
    });

    it("records one null-account entry when neither side is mapped", () => {
      const map = new Map<string, string>();
      expect(only(map)).toEqual([
        {
          buxferId: "9100",
          accountId: null,
          reason: "pending",
          signedAmount: -50,
        },
      ]);
    });
  });

  it("maps mirrored one-sided transfers as unhinted legs", () => {
    expect(byExt(r, 5011)).toMatchObject([
      { account_id: "g1001", amount: -1923.4, type: "transfer" },
    ]);
    expect(byExt(r, 5012)).toMatchObject([
      { account_id: "g1003", amount: 1923.4, type: "transfer" },
    ]);
    for (const i of [...byExt(r, 5011), ...byExt(r, 5012)]) {
      expect(i.transfer).toBeUndefined();
      expect(i.adjustmentKind).toBeUndefined();
    }
  });

  it("marks ledger adjusters and keeps them transfers", () => {
    expect(byExt(r, 5001)[0]).toMatchObject({
      type: "transfer",
      account_id: "g1001",
      amount: 1659.29,
      adjustmentKind: "opening",
    });
    expect(byExt(r, 5033)[0]).toMatchObject({
      type: "transfer",
      amount: 1868.77,
      adjustmentKind: "balance",
    });
    expect(byExt(r, 5033)[0].tags).toBeUndefined();
  });

  it("turns one-sided transfers in valued accounts into observations", () => {
    for (const id of [5002, 5003, 5034, 5035, 5039]) {
      expect(byExt(r, id)).toEqual([]);
      expect(withheldFor(r, id)).toEqual([]);
    }
    expect(r.observations.get("g1007")).toEqual([
      { date: "2024-01-02", signedAmount: 2505.95 },
      { date: "2024-11-03", signedAmount: -162.35 },
      { date: "2026-10-27", signedAmount: 123.45 },
    ]);
    expect(r.observations.get("g1005")).toEqual([
      { date: "2024-01-03", signedAmount: 1144.16 },
      { date: "2024-11-10", signedAmount: 1871.69 },
    ]);
    expect(r.observations.get("g1006")).toEqual([
      { date: "2025-02-04", signedAmount: 1057.31 },
    ]);
    expect(r.observations.has("g1001")).toBe(false);
  });

  describe("settlement rows", () => {
    const settlement = {
      id: 9101,
      status: "cleared",
      description: "settle up",
      amount: 250,
      date: "2024-12-21",
      type: "settlement",
      isFutureDated: false,
      accountId: 1001,
      tags: "",
      tagNames: [],
    } as unknown as BuxferTransaction;

    it("loads as a one-sided transfer out of a ledger account", () => {
      const res = run(fullMap(), 1000, {
        ...snapshot,
        transactions: [settlement],
      });
      expect(items(res)).toHaveLength(1);
      expect(items(res)[0]).toMatchObject({
        account_id: "g1001",
        type: "transfer",
        amount: -250,
        external_id: "9101",
      });
      expect(items(res)[0].transfer).toBeUndefined();
      expect(res.withheld).toEqual([]);
    });

    it("is an observation in a valued account", () => {
      const res = run(fullMap(), 1000, {
        ...snapshot,
        transactions: [{ ...settlement, accountId: 1007 }],
      });
      expect(items(res)).toEqual([]);
      expect(res.observations.get("g1007")).toEqual([
        { date: "2024-12-21", signedAmount: -250 },
      ]);
    });
  });

  it("with tagsMode none sends no tags and counts no ambiguity", () => {
    const res = mapTransactions(snapshot, fullMap(), typeOf, tags, {
      batchSize: 1000,
      tagsMode: "none",
    });
    expect(byExt(res, 5007)).toHaveLength(1);
    for (const i of items(res)) expect("tags" in i).toBe(false);
    expect(res.untaggedAmbiguous).toBe(0);
    expect(byExt(r, 5007)[0].tags).toBeDefined();
  });

  it("also observes two-sided legs touching a valued account", () => {
    const row = {
      id: 9001,
      status: "cleared",
      description: "pay down",
      amount: 100,
      date: "2024-12-20",
      type: "transfer",
      isFutureDated: false,
      fromAccount: { id: 1001, name: "x" },
      toAccount: { id: 1005, name: "y" },
      tags: "",
      tagNames: [],
    } as unknown as BuxferTransaction;
    const res = run(fullMap(), 1000, {
      ...snapshot,
      transactions: [row],
    });
    expect(items(res)).toHaveLength(2);
    expect(res.observations.get("g1005")).toEqual([
      { date: "2024-12-20", signedAmount: 100 },
    ]);
    expect(res.observations.has("g1001")).toBe(false);
  });

  it("withholds rows of an unmapped account", () => {
    const map = fullMap();
    map.delete("1003");
    const res = run(map);
    expect(withheldFor(res, 5006)).toEqual([
      {
        buxferId: "5006",
        accountId: null,
        reason: "account not loaded",
        signedAmount: -253.58,
      },
    ]);
    expect(withheldFor(res, 5012)[0]).toMatchObject({
      reason: "account not loaded",
      signedAmount: 1923.4,
    });
  });

  it("emits one unhinted leg when one side of a transfer is skipped", () => {
    const map = fullMap();
    map.delete("1002");
    const res = run(map);
    expect(byExt(res, 5009)).toHaveLength(1);
    expect(byExt(res, 5009)[0]).toMatchObject({
      account_id: "g1001",
      amount: -451.78,
      type: "transfer",
    });
    expect(byExt(res, 5009)[0].transfer).toBeUndefined();
    // neither side mapped
    map.delete("1001");
    expect(withheldFor(run(map), 5009)[0]).toMatchObject({
      reason: "account not loaded",
    });
  });

  it("withholds when the account has no currency", () => {
    const accounts = snapshot.accounts.map((a) =>
      a.id === "1002" || String(a.id) === "1002"
        ? { ...a, currency: undefined, details: null }
        : a,
    );
    const res = run(fullMap(), 1000, { ...snapshot, accounts } as Snapshot);
    expect(withheldFor(res, 5004)[0]).toMatchObject({ reason: "no currency" });
  });

  it("sorts by date and never splits a group when batching", () => {
    const all = items(r);
    const dates = all.map((i) => i.date);
    expect(dates).toEqual([...dates].sort());
    for (const size of [1, 2, 3, 5]) {
      const res = run(fullMap(), size);
      expect(items(res)).toEqual(all);
      for (const b of res.batches) {
        expect(b.length).toBeGreaterThan(0);
        if (size >= 2) expect(b.length).toBeLessThanOrEqual(size);
      }
      const where = new Map<string, Set<number>>();
      res.batches.forEach((b, n) =>
        b.forEach((i) => {
          const g = i.transfer?.group;
          if (g) where.set(g, (where.get(g) ?? new Set()).add(n));
        }),
      );
      expect(where.size).toBe(1);
      for (const s of where.values()) expect(s.size).toBe(1);
    }
  });

  it("starts a new batch before a group that would straddle", () => {
    const row = (id: number, date: string, extra: object) =>
      ({
        id,
        status: "cleared",
        description: "d",
        amount: 10,
        date,
        type: "expense",
        isFutureDated: false,
        tags: "",
        tagNames: [],
        ...extra,
      }) as unknown as BuxferTransaction;
    const res = run(fullMap(), 2, {
      ...snapshot,
      transactions: [
        row(1, "2024-01-01", { accountId: "1001" }),
        row(2, "2024-01-02", {
          type: "transfer",
          fromAccount: { id: 1001, name: "a" },
          toAccount: { id: 1002, name: "b" },
        }),
      ],
    });
    expect(res.batches.map((b) => b.length)).toEqual([1, 2]);
  });

  it("withholds a leg of an account absent from Buxfer with its own reason", () => {
    const row = {
      id: 9001,
      status: "cleared",
      description: "d",
      amount: 10,
      date: "2024-01-01",
      type: "expense",
      isFutureDated: false,
      tags: "",
      tagNames: [],
      accountId: 4242,
      accountName: "Gone",
    } as unknown as BuxferTransaction;
    const res = run(fullMap(), 1000, {
      ...snapshot,
      transactions: [row],
    } as Snapshot);
    expect(res.withheld.map((w) => w.reason)).toEqual([
      "account absent from Buxfer",
    ]);
  });

  it("keeps account not loaded for an existing account that is not mapped", () => {
    const map = fullMap();
    map.delete("1002");
    const res = run(map);
    expect(withheldFor(res, 5004)[0].reason).toBe("account not loaded");
  });

  it("loads an absent account's row once the owner mapped it, using its currency", () => {
    const row = {
      id: 9002,
      status: "cleared",
      description: "d",
      amount: 10,
      date: "2024-01-01",
      type: "expense",
      isFutureDated: false,
      tags: "",
      tagNames: [],
      accountId: 4242,
    } as unknown as BuxferTransaction;
    const map = new Map([["4242", "gX"]]);
    const res = mapTransactions(
      { ...snapshot, transactions: [row] } as Snapshot,
      map,
      new Map([["gX", "checking"]]),
      tags,
      { batchSize: 10, absentCurrency: new Map([["4242", "EUR"]]) },
    );
    expect(res.batches.flat()[0]).toMatchObject({
      account_id: "gX",
      currency: "EUR",
      amount: -10,
    });
  });

  it("observes a plain income row of a valued account beside its transfer inflow", () => {
    const base = {
      status: "cleared",
      description: "d",
      isFutureDated: false,
      tags: "",
      tagNames: [],
    };
    const snap = {
      manifest: {},
      accounts: [{ id: 7, currency: "ILS", balance: 1100 }],
      transactions: [
        {
          ...base,
          id: 1,
          amount: 1000,
          date: "2024-01-01",
          type: "transfer",
          toAccount: { id: 7, name: "p" },
        },
        {
          ...base,
          id: 2,
          amount: 100,
          date: "2024-06-01",
          type: "income",
          accountId: 7,
        },
      ],
    } as unknown as Snapshot;
    const res = mapTransactions(
      snap,
      new Map([["7", "gp"]]),
      new Map([["gp", "retirement"]]),
      tags,
      { batchSize: 10 },
    );
    expect(res.observations.get("gp")).toEqual([
      { date: "2024-01-01", signedAmount: 1000 },
      { date: "2024-06-01", signedAmount: 100 },
    ]);
  });

  it("withholds only the from leg of a cross-currency transfer whose from side is skipped", () => {
    const map = fullMap();
    map.delete("1001");
    const res = run(map);
    expect(byExt(res, 5013)).toEqual([]);
    expect(withheldFor(res, 5013)).toEqual([
      {
        buxferId: "5013",
        accountId: null,
        reason: "account not loaded",
        signedAmount: -3963.71,
      },
    ]);
  });

  it("loads the from leg and records nothing when the cross-currency target is skipped", () => {
    const map = fullMap();
    map.delete("1004");
    const res = run(map);
    expect(byExt(res, 5013)).toHaveLength(1);
    expect(withheldFor(res, 5013)).toEqual([]);
  });

  it("records no observation for a cross-currency transfer into a valued account", () => {
    const snap = {
      ...snapshot,
      accounts: [
        { id: 1, name: "a", currency: "ILS" },
        { id: 7, name: "p", currency: "USD" },
      ],
      transactions: [
        {
          id: 9200,
          status: "cleared",
          description: "xc",
          amount: 100,
          date: "2024-01-01",
          type: "transfer",
          fromAccount: { id: 1, name: "a" },
          toAccount: { id: 7, name: "p" },
        },
      ],
    } as unknown as Snapshot;
    const res = mapTransactions(
      snap,
      new Map([
        ["1", "ga"],
        ["7", "gp"],
      ]),
      new Map([
        ["ga", "checking"],
        ["gp", "retirement"],
      ]),
      tags,
      { batchSize: 10 },
    );
    expect(res.batches.flat().map((i) => [i.account_id, i.amount])).toEqual([
      ["ga", -100],
    ]);
    expect(res.observations.size).toBe(0);
    expect(res.withheld).toEqual([]);
  });

  it("keeps the one-sided leg of a same-currency transfer whose other side is skipped", () => {
    const map = fullMap();
    map.delete("1002");
    const res = run(map);
    expect(byExt(res, 5009)).toHaveLength(1);
    expect(withheldFor(res, 5009)).toEqual([]);
  });

  it("treats a differently-cased marker tag as the marker", () => {
    const row = {
      id: 9003,
      status: "cleared",
      description: "shop | the note",
      amount: 10,
      date: "2024-01-01",
      type: "expense",
      isFutureDated: false,
      tags: "",
      tagNames: ["Added-By-Moneyman-ETL"],
      accountId: 1001,
    } as unknown as BuxferTransaction;
    const res = run(fullMap(), 1000, { ...snapshot, transactions: [row] });
    expect(items(res)[0]).toMatchObject({
      description: "shop",
      notes: "the note",
    });
    expect(items(res)[0].tags).toBeUndefined();
  });
});
