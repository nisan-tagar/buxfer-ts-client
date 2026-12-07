import { GoaldyHttpError } from "../../../etl/goaldy/client";
import { IngestItem } from "../../../etl/goaldy/api";
import { loadTransactions } from "../../../etl/load/loadTransactions";
import { fakeGoaldyApi } from "../fakeGoaldyApi";

const it_ = (over: Partial<IngestItem>): IngestItem => ({
  account_id: "a1",
  date: "2026-01-01",
  amount: -10,
  description: "x",
  ...over,
});

describe("loadTransactions", () => {
  it("links a hinted pair on run 1 and reports alreadyLinked on run 2", async () => {
    const api = fakeGoaldyApi();
    const batches = [
      [
        it_({ account_id: "a1", amount: -50, transfer: { group: "g1" } }),
        it_({ account_id: "a2", amount: 50, transfer: { group: "g1" } }),
      ],
    ];
    const r1 = await loadTransactions(api, batches, "keep");
    expect(r1.created).toBe(2);
    expect(r1.transfers.hintedLinked).toBe(1);
    const r2 = await loadTransactions(api, batches, "keep");
    expect(r2.created).toBe(0);
    expect(r2.skipped).toBe(2);
    expect(r2.transfers.hintedLinked).toBe(0);
    expect(r2.transfers.alreadyLinked).toBe(1);
  });

  it("aborts on a 500 in batch 2 after batch 1 was written; a re-run skips batch 1", async () => {
    const api = fakeGoaldyApi();
    api.failAt = { method: "ingest", call: 2, status: 500 };
    const batches = [
      [it_({ description: "a" })],
      [it_({ description: "b" })],
      [it_({ description: "c" })],
    ];
    await expect(loadTransactions(api, batches, "keep")).rejects.toBeInstanceOf(
      GoaldyHttpError,
    );
    expect(api.calls.filter((c) => c.method === "ingest")).toHaveLength(2);
    expect([...api.state.transactions.values()].flat()).toHaveLength(1);
    api.failAt = undefined;
    const r = await loadTransactions(api, batches, "keep");
    expect(r.skipped).toBe(1);
    expect(r.created).toBe(2);
  });

  it("offsets error indexes by the batch position and counts copies per key", async () => {
    const api = fakeGoaldyApi();
    const r = await loadTransactions(
      api,
      [
        [it_({ description: "a" }), it_({ description: "a" })],
        [it_({ description: "b" }), it_({ date: "bad" })],
      ],
      "keep",
    );
    expect(r.created).toBe(3);
    expect(r.errors).toEqual([{ index: 3, message: "invalid date" }]);
    const r2 = await loadTransactions(
      api,
      [[it_({ description: "a" }), it_({ description: "a" })]],
      "keep",
    );
    expect(r2.skipped).toBe(2);
  });

  it("replaces tags on matched rows only in replace mode", async () => {
    const api = fakeGoaldyApi();
    await loadTransactions(api, [[it_({ tags: ["t1"] })]], "keep");
    await loadTransactions(api, [[it_({ tags: ["t2"] })]], "keep");
    expect([...api.state.transactions.values()][0][0].tags).toEqual(["t1"]);
    await loadTransactions(api, [[it_({ tags: ["t2"] })]], "replace");
    expect([...api.state.transactions.values()][0][0].tags).toEqual(["t2"]);
  });
});
