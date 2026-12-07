import { BuxferApiClient, BuxferPagingError } from "../client/buxferApiClient";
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

  it("re-pulls when a later page's total disagrees with page 1, then fails", async () => {
    const http = fakeAxios({
      transactions: [
        { numTransactions: "250", transactions: rows(1, 100) },
        { numTransactions: "251", transactions: rows(100, 199) },
        // second attempt
        { numTransactions: "250", transactions: rows(1, 100) },
        { numTransactions: "251", transactions: rows(100, 199) },
      ],
    });
    const failure = new BuxferApiClient("e", "p", http)
      .getAllTransactions()
      .catch((e) => e);
    const err = await failure;
    expect(err).toBeInstanceOf(BuxferPagingError);
    expect(err.message).toMatch(/250/);
    expect(err.message).toMatch(/251/);
    expect(http.pagesRequested("transactions")).toHaveLength(4);
  });

  it("succeeds on the second attempt when the first was interrupted", async () => {
    const http = fakeAxios({
      transactions: [
        { numTransactions: "3", transactions: rows(1, 2) },
        { numTransactions: "3", transactions: [] },
        { numTransactions: "3", transactions: rows(1, 2) },
        { numTransactions: "3", transactions: rows(3, 3) },
      ],
    });
    const all = await new BuxferApiClient("e", "p", http).getAllTransactions();
    expect(all.map((t) => t.id)).toEqual([1, 2, 3]);
  });

  it("stops when a page adds no new ids (Buxfer ignoring page), then fails", async () => {
    const same = { numTransactions: "250", transactions: rows(1, 100) };
    const http = fakeAxios({
      transactions: [same, same, same, same, same, same],
    });
    await expect(
      new BuxferApiClient("e", "p", http).getAllTransactions(),
    ).rejects.toBeInstanceOf(BuxferPagingError);
    expect(http.pagesRequested("transactions").length).toBeLessThanOrEqual(4);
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
