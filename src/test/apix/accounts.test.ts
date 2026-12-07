import { fetchAccountDetails } from "../../apix/accounts";
import { fakeHttp } from "./fakeHttp";
import { fixtureResponse } from "../fixtures/load";

describe("fetchAccountDetails", () => {
  it("returns one details record per account with only the fields the ETL keeps", async () => {
    const http = fakeHttp({ get: fixtureResponse("apix/accounts.json") });
    const details = await fetchAccountDetails({ cookie: "PHPSESSID=x" }, http);
    expect(http.calls.get[0].url).toBe(
      "https://www.buxfer.com/apix/accounts?navStart=1",
    );
    expect(http.calls.get[0].config.headers.cookie).toBe("PHPSESSID=x");
    expect(details).toHaveLength(3);
    expect(details[2]).toEqual({
      id: 3003,
      type: 21,
      typeName: "Pension",
      sectionName: "Pension",
      status: "closed",
      currency: "USD",
      bank: { id: 1, name: "Other" },
    });
    expect(Object.keys(details[0])).not.toContain("balance");
  });
});
