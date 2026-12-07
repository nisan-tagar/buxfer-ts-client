import { fetchAllItems } from "../../apix/paging";

describe("fetchAllItems", () => {
  it("walks pages by navStart until numTotalItems is reached, coercing the string total", async () => {
    const pages = {
      1: { items: [1, 2], numTotalItems: "5" },
      3: { items: [3, 4], numTotalItems: "5" },
      5: { items: [5], numTotalItems: "5" },
    };
    const seen: number[] = [];
    const all = await fetchAllItems(async (n) => {
      seen.push(n);
      return pages[n as 1 | 3 | 5];
    });
    expect(all).toEqual([1, 2, 3, 4, 5]);
    expect(seen).toEqual([1, 3, 5]);
  });

  it("stops on an empty page even when the total claims more", async () => {
    const all = await fetchAllItems(async (n) =>
      n === 1
        ? { items: [1], numTotalItems: "10" }
        : { items: [], numTotalItems: "10" },
    );
    expect(all).toEqual([1]);
  });

  it("does not compare the total lexically", async () => {
    // "100" < "20" lexically; 100 items must still be fetched
    const page = (n: number) => ({
      items: Array.from({ length: 10 }, (_, i) => n + i),
      numTotalItems: "100",
    });
    const all = await fetchAllItems(async (n) => page(n));
    expect(all).toHaveLength(100);
  });
});
