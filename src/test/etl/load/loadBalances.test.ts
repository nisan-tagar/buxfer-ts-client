import { loadBalances } from "../../../etl/load/loadBalances";
import { loadTransactions } from "../../../etl/load/loadTransactions";
import { fakeGoaldyApi } from "../fakeGoaldyApi";

const acct = (id: string, type: string) => ({
  id,
  name: id,
  type,
  currency: "ILS",
  accountNumber: null,
  isClosed: false,
});

describe("loadBalances", () => {
  it("ledger: opening, then delta 0 -> unchanged; valued: created then unchanged", async () => {
    const api = fakeGoaldyApi({
      accounts: [acct("L", "checking"), acct("V", "real_estate")],
    });
    await loadTransactions(
      api,
      [
        [
          {
            account_id: "L",
            date: "2026-01-01",
            amount: -10,
            description: "x",
          },
        ],
      ],
      "keep",
    );
    const plan = {
      valuations: [
        {
          goaldyId: "V",
          type: "real_estate",
          rows: [{ asOfDate: "2026-01-01", value: 100 }],
        },
      ],
      balances: [
        {
          goaldyId: "L",
          asOfDate: "2026-02-01",
          value: 90,
          buxferBalance: 90,
          withheldSum: 0,
        },
      ],
    };
    const r1 = await loadBalances(api, plan);
    expect(r1.balances[0]).toMatchObject({
      basis: "ledger",
      outcome: "opening",
      delta: 100,
    });
    expect(r1.valuations[0]).toMatchObject({ created: 1, unchanged: 0 });
    const r2 = await loadBalances(api, plan);
    expect(r2.balances[0]).toMatchObject({ outcome: "unchanged", delta: 0 });
    expect(r2.valuations[0]).toMatchObject({ created: 0, unchanged: 1 });
  });

  it("chunks valuations at 500 and sums", async () => {
    const api = fakeGoaldyApi({ accounts: [acct("V", "loan")] });
    const rows = Array.from({ length: 1100 }, (_, i) => ({
      asOfDate: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
      value: i,
    }));
    const r = await loadBalances(api, {
      valuations: [{ goaldyId: "V", type: "loan", rows }],
      balances: [],
    });
    expect(api.calls.filter((c) => c.method === "putValuations")).toHaveLength(
      3,
    );
    expect(r.valuations[0].created).toBe(1100);
  });

  it("investment goes through putBalance on the valuation basis", async () => {
    const api = fakeGoaldyApi({ accounts: [acct("I", "investment")] });
    const bal = (value: number) => ({
      valuations: [],
      balances: [
        {
          goaldyId: "I",
          asOfDate: "2026-02-01",
          value,
          buxferBalance: value,
          withheldSum: 0,
        },
      ],
    });
    const r1 = await loadBalances(api, bal(500));
    expect(r1.balances[0]).toMatchObject({
      basis: "valuation",
      outcome: "created",
    });
    const r2 = await loadBalances(api, bal(500));
    expect(r2.balances[0].outcome).toBe("unchanged");
    const r3 = await loadBalances(api, bal(600));
    expect(r3.balances[0].outcome).toBe("updated");
  });

  const ledger = (id: string) => ({
    goaldyId: id,
    asOfDate: "2026-02-01",
    value: 10,
    buxferBalance: 10,
    withheldSum: 0,
  });

  it("records a 400 from putBalance and continues with the next account", async () => {
    const api = fakeGoaldyApi({
      accounts: [acct("A", "checking"), acct("B", "checking")],
    });
    api.failAt = { method: "putBalance", call: 1, status: 400 };
    const r = await loadBalances(api, {
      valuations: [],
      balances: [ledger("A"), ledger("B")],
    });
    expect(r.balances).toHaveLength(2);
    expect(r.balances[0].outcome).toMatch(/^rejected: /);
    expect(r.balances[0].outcome).toContain("injected");
    expect(r.balances[1]).toMatchObject({ basis: "ledger", delta: 10 });
  });

  it("still rejects on a 500", async () => {
    const api = fakeGoaldyApi({ accounts: [acct("A", "checking")] });
    api.failAt = { method: "putBalance", call: 1, status: 500 };
    await expect(
      loadBalances(api, { valuations: [], balances: [ledger("A")] }),
    ).rejects.toThrow(/500/);
  });

  it("records a 400 from putValuations and continues", async () => {
    const api = fakeGoaldyApi({
      accounts: [acct("V", "real_estate"), acct("W", "real_estate")],
    });
    api.failAt = { method: "putValuations", call: 1, status: 400 };
    const row = [{ asOfDate: "2026-01-01", value: 1 }];
    const r = await loadBalances(api, {
      valuations: [
        { goaldyId: "V", type: "real_estate", rows: row },
        { goaldyId: "W", type: "real_estate", rows: row },
      ],
      balances: [],
    });
    expect(r.valuations[0].rejected).toContain("injected");
    expect(r.valuations[1]).toMatchObject({ created: 1 });
  });

  it("drops negative points of an asset series and loads the rest", async () => {
    const api = fakeGoaldyApi({ accounts: [acct("I", "investment")] });
    const r = await loadBalances(api, {
      valuations: [
        {
          goaldyId: "I",
          type: "investment",
          rows: [
            { asOfDate: "2026-01-01", value: -5 },
            { asOfDate: "2026-02-01", value: 7 },
          ],
        },
      ],
      balances: [],
    });
    expect(r.valuations[0]).toMatchObject({ created: 1, dropped: 1 });
    const call = api.calls.find((c) => c.method === "putValuations")!;
    expect(call.args[1]).toEqual([{ asOfDate: "2026-02-01", value: 7 }]);
  });

  it("passes a loan's negative point through", async () => {
    const api = fakeGoaldyApi({ accounts: [acct("N", "loan")] });
    const r = await loadBalances(api, {
      valuations: [
        {
          goaldyId: "N",
          type: "loan",
          rows: [{ asOfDate: "2026-01-01", value: -300 }],
        },
      ],
      balances: [],
    });
    const call = api.calls.find((c) => c.method === "putValuations")!;
    expect(call.args[1]).toEqual([{ asOfDate: "2026-01-01", value: -300 }]);
    expect(r.valuations[0].dropped).toBeUndefined();
  });
});
