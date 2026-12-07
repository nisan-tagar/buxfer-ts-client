import { BuxferApiClient } from "../client/buxferApiClient";
import { fakeAxios, range, rows } from "./fakeAxios";

describe("BuxferApiClient.getAllTransactions", () => {
  it("pages until numTransactions (a string) is reached and dedupes repeated ids", async () => {
    const http = fakeAxios({
      transactions: [
        { numTransactions: "251", transactions: rows(1, 100) },
        { numTransactions: "251", transactions: rows(100, 199) },
        { numTransactions: "251", transactions: rows(200, 251) },
      ],
    });
    const client = new BuxferApiClient("e", "p", http);
    const all = await client.getAllTransactions({ accountId: "7" });
    expect(all.map((t) => t.id)).toEqual(range(1, 251));
    expect(http.pagesRequested("transactions")).toEqual([1, 2, 3]);
    const pageCalls = http.calls.filter((c) =>
      String(c.url).endsWith("/transactions"),
    );
    expect(pageCalls).toHaveLength(3);
    expect(pageCalls.every((c) => c.params.accountId === "7")).toBe(true);
  });

  it("re-pulls once when the count disagrees, then fails naming both counts", async () => {
    const http = fakeAxios({
      transactions: [
        { numTransactions: "3", transactions: rows(1, 2) },
        { numTransactions: "3", transactions: [] },
        // second attempt
        { numTransactions: "3", transactions: rows(1, 2) },
        { numTransactions: "3", transactions: [] },
      ],
    });
    await expect(
      new BuxferApiClient("e", "p", http).getAllTransactions(),
    ).rejects.toThrow(/expected 3 .* received 2/);
  });

  it("passes no startDate or endDate when none are given", async () => {
    const http = fakeAxios({
      transactions: [{ numTransactions: "1", transactions: rows(1, 1) }],
    });
    await new BuxferApiClient("e", "p", http).getAllTransactions();
    const page1 = http.calls.find((c) =>
      String(c.url).endsWith("/transactions"),
    );
    expect(Object.keys(page1!.params).sort()).toEqual(["page", "token"]);
  });
});
