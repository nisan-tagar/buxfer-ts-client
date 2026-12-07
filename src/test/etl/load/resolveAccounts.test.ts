import {
  executeAccountPlan,
  RefusalError,
} from "../../../etl/load/resolveAccounts";
import { AccountAction } from "../../../etl/map/accounts";
import { fakeGoaldyApi } from "../fakeGoaldyApi";

const spec = {
  name: "New",
  type: "checking",
  currency: "ILS",
  institution: null,
  accountNumber: "1234",
};

describe("executeAccountPlan", () => {
  it("aborts before any write when an action is a refusal", async () => {
    const api = fakeGoaldyApi();
    const actions: AccountAction[] = [
      { kind: "create", buxferId: "1", account: spec, archived: false },
      { kind: "refuse", buxferId: "2", reason: "unmapped type X" },
    ];
    await expect(executeAccountPlan(api, actions)).rejects.toThrow(
      /2: unmapped type X/,
    );
    await expect(executeAccountPlan(api, actions)).rejects.toBeInstanceOf(
      RefusalError,
    );
    expect(api.calls.filter((c) => c.method !== "listAccounts")).toEqual([]);
    expect(api.state.accounts).toEqual([]);
  });

  it("creates, archives, patches the number on a name match and maps ids", async () => {
    const api = fakeGoaldyApi({
      accounts: [
        {
          id: "g1",
          name: "Old",
          type: "checking",
          currency: "ILS",
          accountNumber: null,
          isClosed: false,
        },
      ],
    });
    const actions: AccountAction[] = [
      { kind: "create", buxferId: "1", account: spec, archived: true },
      {
        kind: "matched-by-name",
        buxferId: "2",
        goaldyId: "g1",
        patchNumber: "5555",
      },
      { kind: "matched-by-number", buxferId: "3", goaldyId: "g1" },
      { kind: "skip", buxferId: "4" },
      { kind: "matched-by-override", buxferId: "5", goaldyId: "g1" },
    ];
    const { map, report } = await executeAccountPlan(api, actions);
    expect(map.get("1")).toBe("acc_2");
    expect(map.get("2")).toBe("g1");
    expect(map.has("4")).toBe(false);
    expect(api.state.archived.has("acc_2")).toBe(true);
    expect(api.state.accounts[0].accountNumber).toBe("5555");
    expect(report).toEqual({
      matchedByNumber: 1,
      matchedByName: 1,
      matchedByOverride: 1,
      created: 1,
      skipped: 1,
      refused: [],
      warnings: [],
      absent: [],
    });
  });

  it("collects plan warnings into the report", async () => {
    const api = fakeGoaldyApi();
    const actions: AccountAction[] = [
      {
        kind: "create",
        buxferId: "1",
        account: { ...spec, accountNumber: null },
        archived: false,
        warning: "duplicate account number 4821 ignored for 1",
      },
      { kind: "skip", buxferId: "2" },
    ];
    const { report } = await executeAccountPlan(api, actions);
    expect(report.warnings).toEqual([
      "duplicate account number 4821 ignored for 1",
    ]);
  });

  it("reports absent accounts without any API call", async () => {
    const api = fakeGoaldyApi();
    const actions: AccountAction[] = [
      { kind: "absent", buxferId: "7", name: "Old Name", rows: 3 },
    ];
    const { map, report } = await executeAccountPlan(api, actions);
    expect(report.absent).toEqual([
      { buxferId: "7", name: "Old Name", rows: 3 },
    ]);
    expect(map.size).toBe(0);
    expect(api.calls.filter((c) => c.method !== "listAccounts")).toEqual([]);
  });
});
