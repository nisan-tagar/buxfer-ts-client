import { readFileSync } from "fs";
import { join } from "path";
import { mapBudgets } from "../../../etl/map/budgets";
import { normalizeTagPath, tagPaths } from "../../../etl/map/tags";
import { GoaldyTag } from "../../../etl/goaldy/api";
import { BuxferBudget } from "../../../interface";
import { SnapshotTag } from "../../../etl/snapshot";

const dir = join(__dirname, "../../fixtures/snapshot");
const tags: SnapshotTag[] = JSON.parse(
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
  name: t.relativeName!,
  path: paths.byId.get(String(t.id))!,
}));

// Leaf = a tag that no other tag names as its parent.
const parentIds = new Set(tags.map((t) => t.parentId));
const leafPaths = new Set(
  tags
    .filter((t) => !parentIds.has(t.id))
    .map((t) => normalizeTagPath(paths.byId.get(String(t.id))!)),
);

const budget = (overrides: Partial<BuxferBudget> = {}): BuxferBudget => ({
  id: 1,
  budgetId: 1,
  name: "B",
  tagId: 2003,
  tag: {
    id: 2003,
    name: "Living / Food / Groceries",
    relativeName: "Groceries",
    parentId: 2002,
  },
  limit: 100,
  spent: 0,
  balance: 100,
  periodSize: 1,
  periodUnit: "month",
  period: "Dec",
  startDate: "2026-01-01",
  stopDate: null,
  type: 1,
  editMode: 0,
  isRolledOver: 0,
  eventId: null,
  ...overrides,
});

const TODAY = "2026-12-07";
const run = (list: BuxferBudget[], currency = "EUR") =>
  mapBudgets(list, paths, goaldyTags, leafPaths, currency, TODAY);

describe("mapBudgets with the snapshot fixture", () => {
  it("maps the leaf-tag budget onto its Goaldy tag", () => {
    const result = run(budgets);
    expect(result.set).toContainEqual({
      tagId: "g2003",
      amount: 1500,
      currency: "EUR",
      period: "monthly",
      type: "expense",
    });
  });

  it("skips the parent-tag budget as not a leaf", () => {
    const result = run(budgets);
    expect(result.skipped).toContainEqual({
      buxferId: "3002",
      reason: "not a leaf",
    });
    expect(result.set).toHaveLength(3);
  });

  it("skips only the parent-tag budget, maps the two-month one as bimonthly and the type-2 one as income", () => {
    const r = run(budgets);
    expect(r.skipped).toEqual([{ buxferId: "3002", reason: "not a leaf" }]);
    expect(r.set.map((b) => [b.tagId, b.period, b.type])).toEqual([
      ["g2003", "monthly", "expense"],
      ["g2007", "bimonthly", "expense"],
      ["g2014", "monthly", "income"],
    ]);
  });
});

describe("mapBudgets input normalisation", () => {
  it.each([
    [["Living / Food / Groceries"]],
    [["Living/Food/Groceries"]],
    [[" LIVING / food / Groceries "]],
  ])("normalises the caller's leaf set %p", (raw) => {
    const r = mapBudgets(
      budgets,
      paths,
      goaldyTags,
      new Set(raw),
      "EUR",
      TODAY,
    );
    expect(r.set).toContainEqual({
      tagId: "g2003",
      amount: 1500,
      currency: "EUR",
      period: "monthly",
      type: "expense",
    });
  });
});

describe("mapBudgets reasons", () => {
  it("reports unknown tag when tagId is not in the tag tree", () => {
    const r = run([budget({ tagId: 9999 })]);
    expect(r.skipped).toEqual([{ buxferId: "1", reason: "unknown tag" }]);
  });

  it("resolves the tag by numeric tagId", () => {
    expect(run([budget({ tagId: 2003 })]).set).toHaveLength(1);
  });

  it("reports not a leaf for a parent tag", () => {
    const r = run([budget({ tagId: 2012 })]);
    expect(r.skipped).toEqual([{ buxferId: "1", reason: "not a leaf" }]);
  });

  it("reports unknown tag when the leaf has no Goaldy tag", () => {
    const r = mapBudgets([budget()], paths, [], leafPaths, "EUR", TODAY);
    expect(r.skipped).toEqual([{ buxferId: "1", reason: "unknown tag" }]);
  });

  it.each([[NaN], [0], [-5], [Infinity]])(
    "reports invalid limit for limit %p",
    (limit) => {
      const r = run([budget({ limit })]);
      expect(r.skipped).toEqual([
        { buxferId: "1", reason: `invalid limit ${limit}` },
      ]);
    },
  );

  it("reports unsupported period with size and unit", () => {
    const r = run([budget({ periodSize: 4, periodUnit: "month" })]);
    expect(r.skipped).toEqual([
      { buxferId: "1", reason: "unsupported period 4 month" },
    ]);
  });

  it.each([
    [1, "month", "monthly"],
    [1, "week", "weekly"],
    [2, "week", "biweekly"],
    [2, "month", "bimonthly"],
    [3, "month", "quarterly"],
    [1, "year", "annually"],
    [1, " Month ", "monthly"],
    [1, "MONTH", "monthly"],
  ])("maps period %p %p to %p", (periodSize, unit, expected) => {
    const r = run([
      budget({ periodSize, periodUnit: unit as BuxferBudget["periodUnit"] }),
    ]);
    expect(r.skipped).toEqual([]);
    expect(r.set[0].period).toBe(expected);
  });

  it.each([["constructor"], ["__proto__"]])(
    "reports unsupported period for odd unit %p",
    (unit) => {
      const r = run([budget({ periodUnit: unit as never })]);
      expect(r.skipped).toEqual([
        { buxferId: "1", reason: `unsupported period 1 ${unit}` },
      ]);
      expect(r.set).toEqual([]);
    },
  );

  it("maps type 1 to expense and type 2 to income", () => {
    expect(run([budget({ type: 1 })]).set[0].type).toBe("expense");
    expect(run([budget({ type: 2 })]).set[0].type).toBe("income");
  });

  it("reports unsupported budget type", () => {
    const r = run([budget({ type: 3 as unknown as 1 })]);
    expect(r.set).toEqual([]);
    expect(r.skipped).toEqual([
      { buxferId: "1", reason: "unsupported budget type 3" },
    ]);
  });

  it("skips an ended budget but keeps one ending today or later", () => {
    const ended = run([budget({ stopDate: "2026-12-06" })]);
    expect(ended.skipped).toEqual([{ buxferId: "1", reason: "ended" }]);
    expect(run([budget({ stopDate: "2026-12-07" })]).set).toHaveLength(1);
    expect(run([budget({ stopDate: null })]).set).toHaveLength(1);
  });

  it("checks type before ended before tag", () => {
    const r = run([
      budget({ type: 3 as unknown as 1, stopDate: "2020-01-01", tagId: 9999 }),
    ]);
    expect(r.skipped[0].reason).toBe("unsupported budget type 3");
    const r2 = run([budget({ stopDate: "2020-01-01", tagId: 9999 })]);
    expect(r2.skipped[0].reason).toBe("ended");
  });

  it("uses the limit and the default currency", () => {
    const r = run([budget({ limit: 2500.5 })], "GBP");
    expect(r.set).toEqual([
      {
        tagId: "g2003",
        amount: 2500.5,
        currency: "GBP",
        period: "monthly",
        type: "expense",
      },
    ]);
  });
});
