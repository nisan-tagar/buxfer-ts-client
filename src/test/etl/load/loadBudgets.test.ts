import { loadBudgets } from "../../../etl/load/loadBudgets";
import { fakeGoaldyApi } from "../fakeGoaldyApi";

describe("loadBudgets", () => {
  const mapped = {
    set: [{ tagId: "t1", amount: 100, currency: "ILS", period: "monthly" }],
    skipped: [{ buxferId: "9", reason: "not a leaf" }],
  };
  it("sets once, is unchanged on replay, changes when the amount differs, carries skipped", async () => {
    const api = fakeGoaldyApi();
    expect(await loadBudgets(api, mapped)).toEqual({
      set: 1,
      unchanged: 0,
      skipped: mapped.skipped,
    });
    expect(await loadBudgets(api, mapped)).toMatchObject({
      set: 0,
      unchanged: 1,
    });
    const r = await loadBudgets(api, {
      set: [{ ...mapped.set[0], amount: 120 }],
      skipped: [],
    });
    expect(r.set).toBe(1);
    expect(api.calls.filter((c) => c.method === "putBudget")).toHaveLength(2);
  });
});
