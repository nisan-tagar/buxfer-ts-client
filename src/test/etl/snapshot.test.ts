import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  Snapshot,
  readSnapshot,
  resolveSnapshotDir,
  snapshotDirName,
  writeSnapshot,
} from "../../etl/snapshot";

const snap: Snapshot = {
  manifest: {
    pulledAt: "2026-12-06T10:15:30.000Z",
    range: null,
    counts: { accounts: 1, tags: 1, transactions: 1, rules: 1, budgets: 1 },
    libraryVersion: "1.3.0",
    defaultCurrency: "ILS",
  },
  accounts: [
    {
      id: "10",
      name: "Checking",
      currency: "ILS",
      details: {
        id: 10,
        type: 1,
        typeName: "Checking",
        sectionName: "Cash",
        status: "active",
        currency: "ILS",
        bank: { id: 5, name: "Leumi" },
      },
    },
  ],
  tags: [{ id: "1", name: "food", parentId: "0" }],
  transactions: [
    {
      id: 100,
      description: "Coffee",
      amount: 12.5,
      accountId: 10,
      date: "2026-12-05",
      type: "expense",
      status: "cleared",
    },
  ],
  rules: [
    {
      id: "r1",
      filters: [{ field: "description", operator: "contains", value: "Cof" }],
      actions: [{ type: "add_tags", value: "food" }],
    },
  ],
  budgets: [
    {
      id: 301,
      budgetId: 301,
      name: "Food",
      tagId: 21,
      tag: { id: 21, name: "Food", relativeName: "Food", parentId: -1 },
      limit: 500,
      spent: 100,
      balance: 400,
      periodSize: 1,
      periodUnit: "month",
      period: "Dec",
      startDate: "2026-01-01",
      stopDate: null,
      type: 1,
      editMode: 0,
      isRolledOver: 0,
      eventId: null,
    },
  ],
};

describe("snapshot", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-"));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("derives the directory name from pulledAt", () => {
    expect(snapshotDirName("2026-12-06T10:15:30.000Z")).toBe(
      "2026-12-06T10-15-30.000Z",
    );
  });

  it("writes six files atomically under the pulledAt-derived name and reads them back equal", async () => {
    const dir = await writeSnapshot(root, snap);
    expect(path.basename(dir)).toBe("2026-12-06T10-15-30.000Z");
    expect(fs.readdirSync(dir).sort()).toEqual([
      "accounts.json",
      "budgets.json",
      "manifest.json",
      "rules.json",
      "tags.json",
      "transactions.json",
    ]);
    expect(fs.existsSync(dir + ".tmp")).toBe(false);
    expect(await readSnapshot(dir)).toEqual(snap);
  });

  it("leaves no final directory when a write fails midway", async () => {
    const broken = {
      ...snap,
      transactions: [
        { ...snap.transactions[0], amount: BigInt(1) as unknown as number },
      ],
    };
    await expect(writeSnapshot(root, broken)).rejects.toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("replaces a stale .tmp directory from an earlier failed run", async () => {
    const stale = path.join(root, "2026-12-06T10-15-30.000Z.tmp");
    fs.mkdirSync(stale);
    fs.writeFileSync(path.join(stale, "leftover.json"), "{}");
    const dir = await writeSnapshot(root, snap);
    expect(fs.readdirSync(dir)).not.toContain("leftover.json");
    expect(fs.existsSync(stale)).toBe(false);
  });

  it("resolves latest by name and a given path as itself", async () => {
    fs.mkdirSync(path.join(root, "2026-12-01T00-00-00.000Z"));
    fs.mkdirSync(path.join(root, "2026-12-06T10-15-30.000Z"));
    fs.mkdirSync(path.join(root, "2026-12-09T00-00-00.000Z.tmp"));
    fs.writeFileSync(path.join(root, "2027-01-01.txt"), "not a dir");
    expect(await resolveSnapshotDir(root, "latest")).toBe(
      path.join(root, "2026-12-06T10-15-30.000Z"),
    );
    const given = path.join(root, "2026-12-01T00-00-00.000Z");
    expect(await resolveSnapshotDir(root, given)).toBe(given);
    await expect(
      resolveSnapshotDir(root, path.join(root, "missing")),
    ).rejects.toThrow("Snapshot directory not found");
    await expect(
      resolveSnapshotDir(path.join(root, "empty"), "latest"),
    ).rejects.toThrow("empty");
  });
});
