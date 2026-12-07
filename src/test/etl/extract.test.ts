import {
  ExtractDeps,
  defaultCurrencyOf,
  extractSnapshot,
  mergeAccounts,
} from "../../etl/extract";
import { BuxferAccountDetails } from "../../apix/accounts";
import { BuxferAccount, BuxferTransaction } from "../../interface";

function fakeExtractDeps() {
  const accounts: BuxferAccount[] = [
    { id: "1", name: "Checking", currency: "ILS" },
    { id: "2", name: "Cash", currency: "USD" },
  ];
  const details: BuxferAccountDetails[] = [
    {
      id: 1,
      type: 0,
      typeName: "Checking",
      sectionName: "Checking",
      status: "active",
      currency: null,
      bank: { id: 1, name: "Other" },
    },
  ];
  const transactions: BuxferTransaction[] = [1, 2, 3].map((n) => ({
    id: n,
    description: `t${n}`,
    amount: n,
    accountId: 1,
    date: "2026-12-01",
    type: "expense",
    status: "cleared",
  }));
  const lines: string[] = [];
  const counters = {
    loginCalls: 0,
    lastTransactionParams: "unset" as unknown,
  };
  const deps: ExtractDeps = {
    api: {
      getAccounts: async () => accounts,
      getTags: async () => [{ id: "7", name: "food", parentId: "0" }],
      getBudgets: async () => [],
      getAllTransactions: async (params?: Record<string, any>) => {
        counters.lastTransactionParams = params;
        return transactions;
      },
    },
    apix: {
      login: async () => {
        counters.loginCalls++;
        return { cookie: "c" };
      },
      accounts: async () => details,
      rules: async () => [{ id: "r1", filters: [], actions: [] }],
    },
    now: () => new Date("2026-12-06T10:15:30.000Z"),
    libraryVersion: "1.3.0",
    log: (line) => lines.push(line),
  };
  return { deps, lines, counters };
}

describe("extractSnapshot", () => {
  it("pulls everything, logs in to apix once, merges details by id and fills the manifest", async () => {
    const { deps, counters } = fakeExtractDeps();
    const snap = await extractSnapshot(deps, {});
    expect(counters.loginCalls).toBe(1);
    expect(counters.lastTransactionParams).toBeUndefined();
    expect(snap.accounts[0].details?.typeName).toBe("Checking");
    expect(snap.manifest).toEqual({
      pulledAt: "2026-12-06T10:15:30.000Z",
      range: null,
      counts: { accounts: 2, tags: 1, transactions: 3, rules: 1, budgets: 0 },
      libraryVersion: "1.3.0",
      defaultCurrency: "ILS",
    });
    expect(Object.keys(snap)).toEqual([
      "manifest",
      "accounts",
      "tags",
      "transactions",
      "rules",
      "budgets",
    ]);
  });

  it("keeps an account missing from apix with details null and names it in the log", async () => {
    const { deps, lines } = fakeExtractDeps();
    const snap = await extractSnapshot(deps, {});
    expect(snap.accounts[1].id).toBe("2");
    expect(snap.accounts[1].details).toBeNull();
    expect(lines).toEqual(["account 2 (Cash) has no apix details"]);
  });

  it("drops an apix account missing from the public API and logs it", async () => {
    const { deps, lines } = fakeExtractDeps();
    const extra: BuxferAccountDetails = {
      id: 9,
      type: 0,
      typeName: "Cash",
      sectionName: "Cash",
      status: "active",
      currency: "USD",
      bank: null,
    };
    const original = deps.apix.accounts;
    deps.apix.accounts = async (s) => [...(await original(s)), extra];
    const snap = await extractSnapshot(deps, {});
    expect(snap.accounts.map((a) => a.id)).toEqual(["1", "2"]);
    expect(lines).toContain("apix account 9 not in public API");
  });

  it("passes --from through as startDate with today as endDate", async () => {
    const { deps, counters } = fakeExtractDeps();
    const snap = await extractSnapshot(deps, { from: "2024-01-01" });
    expect(counters.lastTransactionParams).toEqual({
      startDate: "2024-01-01",
      endDate: "2026-12-06",
    });
    expect(snap.manifest.range).toEqual({ from: "2024-01-01" });
  });
});

describe("mergeAccounts / defaultCurrencyOf", () => {
  it("returns null default currency when no detail has a null currency", () => {
    const merged = mergeAccounts(
      [{ id: "2", currency: "USD" }],
      [
        {
          id: 2,
          type: 0,
          typeName: "Cash",
          sectionName: "Cash",
          status: "active",
          currency: "USD",
          bank: null,
        },
      ],
    );
    expect(defaultCurrencyOf(merged)).toBeNull();
  });
});
