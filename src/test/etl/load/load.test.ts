import * as path from "path";
import { EtlConfig } from "../../../etl/config";
import { loadSnapshot } from "../../../etl/load/load";
import { RefusalError } from "../../../etl/load/resolveAccounts";
import { readSnapshot, Snapshot } from "../../../etl/snapshot";
import { fakeGoaldyApi } from "../fakeGoaldyApi";

const config: EtlConfig = {
  goaldy: { baseUrl: "http://localhost:1", tokenEnv: "X" },
  load: { tags: "replace" },
  accounts: {},
};
const WRITES = [
  "createAccount",
  "patchAccount",
  "archiveAccount",
  "createTag",
  "ingest",
  "putBalance",
  "putValuations",
  "putBudget",
  "deleteFinancialData",
];
const opts = (over: Partial<Parameters<typeof loadSnapshot>[3]> = {}) => ({
  dryRun: false,
  reset: false,
  tags: "replace" as const,
  skip: new Set<"transactions" | "balances" | "budgets">(),
  log: () => {},
  ...over,
});

let snapshot: Snapshot;
beforeAll(async () => {
  snapshot = await readSnapshot(
    path.resolve(__dirname, "../../fixtures/snapshot"),
  );
});
const order = (calls: { method: string }[]) => {
  const out: string[] = [];
  for (const c of calls)
    if (out[out.length - 1] !== c.method) out.push(c.method);
  return out;
};

describe("loadSnapshot", () => {
  it("tags none loads untagged rows and never clears existing tags", async () => {
    const api = fakeGoaldyApi();
    const r = await loadSnapshot(api, snapshot, config, opts({ tags: "none" }));
    const ingests = api.calls.filter((c) => c.method === "ingest");
    expect(ingests.length).toBeGreaterThan(0);
    for (const c of ingests) {
      const [batch, options] = c.args as [
        { tags?: unknown }[],
        { onExisting: { tags: string } },
      ];
      expect(options.onExisting.tags).toBe("keep");
      for (const i of batch) expect("tags" in i).toBe(false);
    }
    expect(r.transactions.untaggedAmbiguous).toBe(0);
  });

  it("runs accounts, tags, transactions, balances, budgets in order", async () => {
    const api = fakeGoaldyApi();
    const r = await loadSnapshot(api, snapshot, config, opts());
    const seq = order(api.calls);
    const first = (m: string) => seq.indexOf(m);
    expect(first("createAccount")).toBeLessThan(first("createTag"));
    expect(first("createTag")).toBeLessThan(first("ingest"));
    expect(first("ingest")).toBeLessThan(first("putBalance"));
    expect(first("putBalance")).toBeLessThan(first("putBudget"));
    expect(r.accounts.created).toBe(7);
    expect(r.transactions.created).toBeGreaterThan(0);
    expect(r.budgets.set).toBeGreaterThan(0);
  });

  it("dry-run makes no write call and reports planned counts", async () => {
    const api = fakeGoaldyApi();
    const lines: string[] = [];
    const r = await loadSnapshot(
      api,
      snapshot,
      config,
      opts({ dryRun: true, reset: true, log: (l) => lines.push(l) }),
    );
    expect(api.calls.filter((c) => WRITES.includes(c.method))).toEqual([]);
    expect(r.accounts.created).toBe(7);
    expect(r.tags.created).toBeGreaterThan(0);
    expect(r.transactions.created).toBeGreaterThan(0);
    expect(r.balances.every((b) => b.outcome === "planned")).toBe(true);
    expect(lines.join("\n")).toMatch(/would reset/);
    expect(lines.join("\n")).toMatch(/Buxfer balance/);
    expect(lines.join("\n")).toMatch(/expected adjustment/);

    const real = await loadSnapshot(fakeGoaldyApi(), snapshot, config, opts());
    expect(r.transactions.created).toBe(real.transactions.created);
    expect(r.tags.created).toBe(real.tags.created);
    expect(r.budgets.set).toBe(real.budgets.set);
    expect(r.transactions.withheld).toEqual(real.transactions.withheld);
  });

  it("honours skip", async () => {
    const api = fakeGoaldyApi();
    const r = await loadSnapshot(
      api,
      snapshot,
      config,
      opts({ skip: new Set(["transactions", "balances", "budgets"]) }),
    );
    const methods = api.calls.map((c) => c.method);
    for (const m of ["ingest", "putBalance", "putValuations", "putBudget"]) {
      expect(methods).not.toContain(m);
    }
    expect(r.transactions.created).toBe(0);
    expect(r.balances).toEqual([]);
    expect(r.budgets).toEqual({ set: 0, unchanged: 0, skipped: [] });
  });

  it("reset deletes financial data first", async () => {
    const api = fakeGoaldyApi();
    await loadSnapshot(api, snapshot, config, opts({ reset: true }));
    const writes = api.calls.filter((c) => WRITES.includes(c.method));
    expect(writes[0].method).toBe("deleteFinancialData");
  });

  it("the fake reset wipes accounts and tags", async () => {
    const api = fakeGoaldyApi({
      accounts: [
        {
          id: "old",
          name: "Old",
          type: "checking",
          currency: "ILS",
          accountNumber: null,
          isClosed: false,
        },
      ],
    });
    await api.deleteFinancialData();
    expect(api.state.accounts).toEqual([]);
    expect(api.state.tags).toEqual([]);
  });

  it("a refuse action aborts before any write", async () => {
    const api = fakeGoaldyApi({
      accounts: [
        {
          id: "g1",
          name: "4821-Alder Bank Everyday",
          type: "credit",
          currency: "ILS",
          accountNumber: null,
          isClosed: false,
        },
      ],
    });
    await expect(
      loadSnapshot(api, snapshot, config, opts()),
    ).rejects.toBeInstanceOf(RefusalError);
    expect(api.calls.filter((c) => WRITES.includes(c.method))).toEqual([]);
  });

  describe("refusals with --reset", () => {
    const mismatched = () =>
      fakeGoaldyApi({
        accounts: [
          {
            id: "g1",
            name: "4821-Alder Bank Everyday",
            type: "credit",
            currency: "ILS",
            accountNumber: null,
            isClosed: false,
          },
        ],
      });

    it("refuses before reset wipes the target", async () => {
      const api = mismatched();
      await expect(
        loadSnapshot(api, snapshot, config, opts({ reset: true })),
      ).rejects.toBeInstanceOf(RefusalError);
      expect(api.calls.filter((c) => WRITES.includes(c.method))).toEqual([]);
      expect(api.state.accounts).toHaveLength(1);
    });

    it("dry-run with reset logs the table, then refuses, without deleting", async () => {
      const api = mismatched();
      const lines: string[] = [];
      await expect(
        loadSnapshot(
          api,
          snapshot,
          config,
          opts({ dryRun: true, reset: true, log: (l) => lines.push(l) }),
        ),
      ).rejects.toBeInstanceOf(RefusalError);
      expect(lines).toContain("Account resolution");
      expect(lines.join("\n")).toMatch(/-> refuse \(/);
      expect(api.calls.map((c) => c.method)).not.toContain(
        "deleteFinancialData",
      );
    });

    it("dry-run logs the resolution table before refusing", async () => {
      const api = mismatched();
      const lines: string[] = [];
      await expect(
        loadSnapshot(
          api,
          snapshot,
          config,
          opts({ dryRun: true, log: (l) => lines.push(l) }),
        ),
      ).rejects.toBeInstanceOf(RefusalError);
      expect(lines).toContain("Account resolution");
      expect(lines.join("\n")).toMatch(/-> refuse \(/);
    });
  });

  it("is idempotent on a second run", async () => {
    const api = fakeGoaldyApi();
    const r1 = await loadSnapshot(api, snapshot, config, opts());
    const r2 = await loadSnapshot(api, snapshot, config, opts());
    expect(r2.transactions.created).toBe(0);
    expect(r2.transactions.skipped).toBe(r1.transactions.created);
    expect(r2.accounts.created).toBe(0);
    expect(r2.tags.created).toBe(0);
    expect(r2.balances.every((b) => b.outcome === "unchanged")).toBe(true);
    expect(r2.valuations.every((v) => v.created === 0 && v.updated === 0)).toBe(
      true,
    );
    expect(r2.budgets).toMatchObject({ set: 0, unchanged: r1.budgets.set });
  });

  it("skips every budget when the manifest has no default currency", async () => {
    const api = fakeGoaldyApi();
    const noCurrency: Snapshot = {
      ...snapshot,
      manifest: { ...snapshot.manifest, defaultCurrency: null },
    };
    const r = await loadSnapshot(api, noCurrency, config, opts());
    expect(r.budgets.set).toBe(0);
    expect(r.budgets.unchanged).toBe(0);
    expect(r.budgets.skipped).toEqual(
      snapshot.budgets.map((b) => ({
        buxferId: String(b.id),
        reason: "no default currency",
      })),
    );
    expect(snapshot.budgets.length).toBeGreaterThan(0);
    const methods = api.calls.map((c) => c.method);
    expect(methods).not.toContain("getBudget");
    expect(methods).not.toContain("putBudget");
  });

  describe("accounts absent from Buxfer", () => {
    const withAbsent = (): Snapshot => ({
      ...snapshot,
      transactions: [
        ...snapshot.transactions,
        {
          id: 9100,
          status: "cleared",
          description: "ghost",
          amount: 5,
          date: "2024-02-01",
          type: "expense",
          isFutureDated: false,
          tags: "",
          tagNames: [],
          accountId: 4242,
          accountName: "Gone Account",
        } as never,
      ],
    });

    it("reports them and withholds their rows, in a real run and a dry run", async () => {
      const lines: string[] = [];
      const real = await loadSnapshot(
        fakeGoaldyApi(),
        withAbsent(),
        config,
        opts(),
      );
      expect(real.accounts.absent).toEqual([
        { buxferId: "4242", name: "Gone Account", rows: 1 },
      ]);
      expect(real.transactions.withheld["account absent from Buxfer"]).toBe(1);
      const dry = await loadSnapshot(
        fakeGoaldyApi(),
        withAbsent(),
        config,
        opts({ dryRun: true, log: (l) => lines.push(l) }),
      );
      expect(dry.accounts.absent).toEqual(real.accounts.absent);
      expect(dry.transactions.withheld).toEqual(real.transactions.withheld);
      expect(lines.join("\n")).toMatch(/absent.*4242.*Gone Account.*1 row/);
    });

    it("loads the row when config creates the account", async () => {
      const api = fakeGoaldyApi();
      const r = await loadSnapshot(
        api,
        withAbsent(),
        {
          ...config,
          accounts: {
            "4242": { create: { type: "checking", currency: "ILS" } },
          },
        },
        opts(),
      );
      expect(r.accounts.absent).toEqual([]);
      expect(r.accounts.created).toBe(8);
      expect(r.transactions.withheld["account absent from Buxfer"]).toBe(
        undefined,
      );
      expect(api.state.archived.size).toBe(2);
    });

    it("a second run matches the created account by name instead of creating again", async () => {
      const api = fakeGoaldyApi();
      const cfg: EtlConfig = {
        ...config,
        accounts: {
          "4242": { create: { type: "checking", currency: "ILS" } },
        },
      };
      const r1 = await loadSnapshot(api, withAbsent(), cfg, opts());
      const count = api.state.accounts.length;
      const r2 = await loadSnapshot(api, withAbsent(), cfg, opts());
      expect(r1.accounts.created).toBe(8);
      expect(r2.accounts.created).toBe(0);
      expect(r2.transactions.created).toBe(0);
      expect(r2.transactions.skipped).toBe(r1.transactions.created);
      expect(api.state.accounts.length).toBe(count);
    });
  });
});
