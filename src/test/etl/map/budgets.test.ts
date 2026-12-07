import { readFileSync } from "fs";
import { join } from "path";
import { mapBudgets } from "../../../etl/map/budgets";
import { normalizeTagPath, tagPaths } from "../../../etl/map/tags";
import { GoaldyTag } from "../../../etl/goaldy/api";
import { BuxferBudget, BuxferTag } from "../../../interface";

const dir = join(__dirname, "../../fixtures/snapshot");
const tags: BuxferTag[] = JSON.parse(
  readFileSync(join(dir, "tags.json"), "utf8"),
);
const budgets: BuxferBudget[] = JSON.parse(
  readFileSync(join(dir, "budgets.json"), "utf8"),
);

const paths = tagPaths(tags);

// One Goaldy tag per Buxfer tag, id "g<buxferId>", at the same path.
const goaldyTags: GoaldyTag[] = tags.map((t) => ({
  id: `g${t.id}`,
  parentId: null,
  name: t.name,
  path: paths.byId.get(t.id)!,
}));

// Leaf = a tag that no other tag names as its parent.
const parentIds = new Set(tags.map((t) => t.parentId));
const leafPaths = new Set(
  tags
    .filter((t) => !parentIds.has(t.id))
    .map((t) => normalizeTagPath(paths.byId.get(t.id)!)),
);

const budget = (overrides: Partial<BuxferBudget> = {}): BuxferBudget => ({
  id: "1",
  name: "B",
  limit: "100",
  remaining: 0,
  period: "1 month",
  currentPeriod: "Dec 2026",
  tags: "Groceries",
  keywords: [],
  ...overrides,
});

const run = (list: BuxferBudget[], currency = "EUR") =>
  mapBudgets(list, paths, goaldyTags, leafPaths, currency);

describe("mapBudgets with the snapshot fixture", () => {
  it("maps the leaf-tag budget onto its Goaldy tag", () => {
    const result = run(budgets);
    expect(result.set).toContainEqual({
      tagId: "g2003",
      amount: 1500,
      currency: "EUR",
      period: "monthly",
    });
  });

  it("skips the parent-tag budget as not a leaf", () => {
    const result = run(budgets);
    expect(result.skipped).toEqual([
      { buxferId: "3002", reason: "not a leaf" },
    ]);
    expect(result.set).toHaveLength(1);
  });
});

describe("mapBudgets input normalisation", () => {
  it.each([
    [["Living / Food / Groceries"]],
    [["Living/Food/Groceries"]],
    [[" LIVING / food / Groceries "]],
  ])("normalises the caller's leaf set %p", (raw) => {
    const r = mapBudgets(budgets, paths, goaldyTags, new Set(raw), "EUR");
    expect(r.set).toContainEqual({
      tagId: "g2003",
      amount: 1500,
      currency: "EUR",
      period: "monthly",
    });
  });
});

describe("mapBudgets reasons", () => {
  it("reports several tags when more than one name is given", () => {
    const r = run([budget({ tags: "Groceries, Dining" })]);
    expect(r.skipped).toEqual([{ buxferId: "1", reason: "several tags" }]);
  });

  it("drops empty segments so a trailing comma is still one tag", () => {
    const r = run([budget({ tags: "Groceries," })]);
    expect(r.set).toHaveLength(1);
    expect(r.skipped).toEqual([]);
  });

  it.each([[""], [" , "], ["Nope"]])(
    "reports unknown tag for tags %p",
    (tagsText) => {
      const r = run([budget({ tags: tagsText })]);
      expect(r.skipped).toEqual([{ buxferId: "1", reason: "unknown tag" }]);
    },
  );

  it("reports ambiguous tag when the name has several paths", () => {
    const r = run([budget({ tags: "Fees" })]);
    expect(r.skipped).toEqual([{ buxferId: "1", reason: "ambiguous tag" }]);
  });

  it("reports not a leaf for a parent tag", () => {
    const r = run([budget({ tags: "Leisure" })]);
    expect(r.skipped).toEqual([{ buxferId: "1", reason: "not a leaf" }]);
  });

  it("reports unknown tag when the leaf has no Goaldy tag", () => {
    const r = mapBudgets([budget()], paths, [], leafPaths, "EUR");
    expect(r.skipped).toEqual([{ buxferId: "1", reason: "unknown tag" }]);
  });

  it.each([["abc"], ["0"], ["-5"], [""], ["Infinity"]])(
    "reports invalid limit for limit %p",
    (limit) => {
      const r = run([budget({ limit })]);
      expect(r.skipped).toEqual([
        { buxferId: "1", reason: `invalid limit ${limit}` },
      ]);
    },
  );

  it("reports unsupported period with the original text", () => {
    const r = run([budget({ period: "2 days" })]);
    expect(r.skipped).toEqual([
      { buxferId: "1", reason: "unsupported period 2 days" },
    ]);
  });

  it.each([
    ["1 month", "monthly"],
    ["monthly", "monthly"],
    ["MONTHLY", "monthly"],
    ["  1 Month ", "monthly"],
    ["1 week", "weekly"],
    ["weekly", "weekly"],
    ["2 weeks", "biweekly"],
    ["biweekly", "biweekly"],
    ["3 months", "quarterly"],
    ["quarterly", "quarterly"],
    ["1 year", "annually"],
    ["annually", "annually"],
    ["yearly", "annually"],
  ])("maps period %p to %p", (period, expected) => {
    const r = run([budget({ period })]);
    expect(r.skipped).toEqual([]);
    expect(r.set[0].period).toBe(expected);
  });

  it.each([["constructor"], ["toString"], ["__proto__"]])(
    "reports unsupported period for inherited key %p",
    (period) => {
      const r = run([budget({ period })]);
      expect(r.skipped).toEqual([
        { buxferId: "1", reason: `unsupported period ${period}` },
      ]);
      expect(r.set).toEqual([]);
    },
  );

  it("uses Number(limit) and the default currency", () => {
    const r = run([budget({ limit: "2500.50" })], "GBP");
    expect(r.set).toEqual([
      { tagId: "g2003", amount: 2500.5, currency: "GBP", period: "monthly" },
    ]);
  });
});
