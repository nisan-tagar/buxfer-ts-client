import { fetchRules, mapApixRule } from "../../apix/rules";
import { fakeHttp } from "./fakeHttp";
import { fixtureData, fixtureResponse } from "../fixtures/load";

describe("mapApixRule", () => {
  it("maps every known filter and action onto the rule engine's vocabulary", () => {
    const rules = fixtureData("apix/rules.json").items.map(mapApixRule);
    expect(rules[0]).toEqual({
      id: "1",
      filters: [
        {
          field: "description",
          operator: "contains_phrase",
          value: "super pharm",
        },
      ],
      actions: [{ type: "add_tags", value: "Groceries, Pharmacy" }],
    });
    expect(rules[1].filters).toEqual([
      { field: "amount", operator: "gt", value: "1000" },
    ]);
    expect(rules[1].actions).toEqual([
      { type: "set_type", value: "Transfer" },
      { type: "set_status", value: "Cleared" },
    ]);
    expect(rules[2]).toMatchObject({
      filters: [
        { field: "account", operator: "equals", value: "Main checking" },
      ],
      actions: [{ type: "set_transfer_destination_account", value: "456" }],
    });
  });

  it("keeps what it cannot map under unmapped and omits unmapped when empty", () => {
    const rules = fixtureData("apix/rules.json").items.map(mapApixRule);
    expect(rules[3].filters).toEqual([]);
    expect(rules[3].unmapped).toEqual({
      filters: [{ filter: "memo", matchType: "contains_text", value: "x" }],
      actions: [{ action: "attachment_add", value: 1 }],
    });
    expect(rules[0]).not.toHaveProperty("unmapped");
  });
});

describe("fetchRules", () => {
  it("pages /apix/rules with the session cookie", async () => {
    const http = fakeHttp({ get: fixtureResponse("apix/rules.json") });
    const rules = await fetchRules({ cookie: "c=1" }, http);
    expect(http.calls.get[0].url).toBe(
      "https://www.buxfer.com/apix/rules?navStart=1",
    );
    expect(http.calls.get[0].config.headers.cookie).toBe("c=1");
    expect(rules).toHaveLength(4);
  });
});
