import { readFileSync } from "fs";
import { join } from "path";
import {
  normalizeTagPath,
  pathsForTagNames,
  planTagTree,
  tagPaths,
} from "../../../etl/map/tags";
import { SnapshotTag } from "../../../etl/snapshot";
import { GoaldyTag } from "../../../etl/goaldy/api";

const tags: SnapshotTag[] = JSON.parse(
  readFileSync(join(__dirname, "../../fixtures/snapshot/tags.json"), "utf8"),
);

const goaldyTag = (path: string, id: string): GoaldyTag => {
  const parts = path.split(" / ");
  return {
    id,
    name: parts[parts.length - 1],
    path,
    parentId: null,
  };
};

describe("tagPaths", () => {
  it("builds a 3-level path", () => {
    expect(tagPaths(tags).byId.get("2003")).toBe("Living / Food / Groceries");
  });

  it("keys byName on the full-path name Buxfer puts in tagNames", () => {
    const p = tagPaths(tags);
    expect(p.byName.get("Living / Bills / Fees")).toEqual([
      "Living / Bills / Fees",
    ]);
    expect(p.byName.get("Finance / Banking / Fees")).toEqual([
      "Finance / Banking / Fees",
    ]);
    expect(p.byName.has("Fees")).toBe(false);
  });

  it("builds paths from relativeName, not the full-path name", () => {
    const t: SnapshotTag[] = [
      { id: 1, name: "Kids", parentId: -1, relativeName: "Kids" },
      {
        id: 2,
        name: "Kids / Activities",
        parentId: 1,
        relativeName: "Activities",
      },
    ];
    expect(tagPaths(t).byId.get("2")).toBe("Kids / Activities");
    expect(tagPaths(t).byName.get("Kids / Activities")).toEqual([
      "Kids / Activities",
    ]);
  });

  it.each([["-1"], [-1], [null]])("treats parentId %p as root", (parentId) => {
    const t = [{ id: 1, name: "A", parentId }] as unknown as SnapshotTag[];
    expect(tagPaths(t).byId.get("1")).toBe("A");
  });

  it("treats an unknown parent as root", () => {
    const t: SnapshotTag[] = [{ id: 1, name: "A", parentId: 999 }];
    expect(tagPaths(t).byId.get("1")).toBe("A");
  });
});

describe("pathsForTagNames", () => {
  const paths = tagPaths(tags);

  it("resolves unique names and dedupes", () => {
    expect(
      pathsForTagNames(
        ["Living / Food / Groceries", "Living / Food / Groceries"],
        paths,
      ),
    ).toEqual({
      paths: ["Living / Food / Groceries"],
      ambiguous: [],
      unknown: [],
    });
  });

  it("reports ambiguous names", () => {
    const dup = tagPaths([
      { id: 1, name: "Fees", parentId: -1, relativeName: "Fees" },
      { id: 2, name: "Fees", parentId: -1, relativeName: "Fees" },
      { id: 3, name: "Dining", parentId: -1, relativeName: "Dining" },
    ]);
    expect(pathsForTagNames(["Fees", "Dining"], dup)).toEqual({
      paths: ["Dining"],
      ambiguous: ["Fees"],
      unknown: [],
    });
  });

  it("drops the marker tag", () => {
    const withMarker = tagPaths([
      ...tags,
      { id: 9, name: "added-by-moneyman-etl", parentId: -1 },
    ]);
    expect(
      pathsForTagNames(
        ["Added-By-Moneyman-ETL", "Living / Food / Dining"],
        withMarker,
      ),
    ).toEqual({
      paths: ["Living / Food / Dining"],
      ambiguous: [],
      unknown: [],
    });
  });

  it("reports unknown names", () => {
    expect(pathsForTagNames(["Nope"], paths)).toEqual({
      paths: [],
      ambiguous: [],
      unknown: ["Nope"],
    });
  });
});

describe("planTagTree", () => {
  it("plans parents before children against an empty Goaldy", () => {
    const plan = planTagTree(tags, []);
    expect(plan).toHaveLength(tags.length);
    expect(plan[0]).toEqual({ name: "Living", parentPath: null });
    const idx = (p: string) =>
      plan.findIndex(
        (x) => (x.parentPath ? x.parentPath + " / " : "") + x.name === p,
      );
    expect(idx("Living / Food")).toBeLessThan(idx("Living / Food / Dining"));
    expect(idx("Living")).toBeLessThan(idx("Living / Food"));
    expect(plan.find((x) => x.name === "Dining")?.parentPath).toBe(
      "Living / Food",
    );
  });

  it("creates the leaf name, not the full path, under the right parent", () => {
    const plan = planTagTree(tags, []);
    expect(plan.find((x) => x.name === "Groceries")).toEqual({
      name: "Groceries",
      parentPath: "Living / Food",
    });
    expect(plan.map((x) => x.name).every((n) => !n.includes(" / "))).toBe(true);
  });

  it("returns only missing tags, case-insensitively", () => {
    const plan = planTagTree(tags, [
      goaldyTag("living", "g1"),
      goaldyTag("LIVING / food", "g2"),
    ]);
    const names = plan.map((p) => p.name);
    expect(names).not.toContain("Food");
    expect(plan.find((p) => p.name === "Groceries")).toEqual({
      name: "Groceries",
      parentPath: "Living / Food",
    });
    expect(plan.find((p) => p.name === "Bills")?.parentPath).toBe("Living");
  });

  it("skips a present tag but still plans its missing children", () => {
    const plan = planTagTree(tags, [goaldyTag("Living / Food", "g")]);
    expect(plan.map((p) => p.name)).toContain("Groceries");
    expect(plan.map((p) => p.name)).not.toContain("Food");
  });
});

describe("normalizeTagPath", () => {
  it("trims, lowercases and rejoins", () => {
    expect(normalizeTagPath(" Living/ food /Groceries ")).toBe(
      "living / food / groceries",
    );
  });
});
