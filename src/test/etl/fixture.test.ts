import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { readSnapshot } from "../../etl/snapshot";
import {
  generateFixtureSnapshot,
  writeFixtureFiles,
} from "../../etl/fixture/genSnapshotFixture";

const FIXTURE_DIR = "src/test/fixtures/snapshot";
const FILES = [
  "manifest",
  "accounts",
  "tags",
  "transactions",
  "rules",
  "budgets",
].map((k) => `${k}.json`);

describe("synthetic snapshot fixture", () => {
  it("the committed fixture is a readable snapshot that covers the cases the mapping tests need", async () => {
    const snap = await readSnapshot(FIXTURE_DIR);
    expect(new Set(snap.accounts.map((a) => a.details?.typeName))).toEqual(
      new Set([
        "Checking",
        "Savings",
        "Credit card",
        "Investment",
        "Loan",
        "House",
        "Pension",
      ]),
    );
    expect(snap.transactions.some((t) => t.fromAccount && t.toAccount)).toBe(
      true,
    );
    expect(
      snap.transactions.filter((t) => t.description === "Balance adjustment")
        .length,
    ).toBeGreaterThanOrEqual(3);
    expect(
      snap.transactions.some(
        (t) =>
          t.tagNames?.includes("added-by-moneyman-etl") &&
          t.description.includes(" | "),
      ),
    ).toBe(true);
    expect(snap.transactions.some((t) => t.isFutureDated)).toBe(true);
    expect(snap.manifest.counts.transactions).toBe(snap.transactions.length);
  });

  it("regenerating the fixture is byte-identical", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fixture-"));
    try {
      await writeFixtureFiles(tmp, generateFixtureSnapshot());
      for (const f of FILES) {
        expect(fs.readFileSync(path.join(tmp, f), "utf8")).toBe(
          fs.readFileSync(path.join(FIXTURE_DIR, f), "utf8"),
        );
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
