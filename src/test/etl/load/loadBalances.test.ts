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
        { goaldyId: "V", rows: [{ asOfDate: "2026-01-01", value: 100 }] },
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
      valuations: [{ goaldyId: "V", rows }],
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
});
