import { loadTags } from "../../../etl/load/loadTags";
import { fakeGoaldyApi } from "../fakeGoaldyApi";

describe("loadTags", () => {
  const plan = [
    { name: "Food", parentPath: null },
    { name: "Groceries", parentPath: "Food" },
    { name: "added-by-moneyman-etl", parentPath: null },
  ];
  it("creates parents first, skips the marker, and a second run creates 0", async () => {
    const api = fakeGoaldyApi();
    const r1 = await loadTags(api, plan);
    expect(r1.created).toBe(2);
    expect(r1.tree.map((t) => t.path)).toEqual(["Food", "Food / Groceries"]);
    expect(api.state.tags[1].parentId).toBe(api.state.tags[0].id);
    const r2 = await loadTags(api, []);
    expect(r2.created).toBe(0);
  });
  it("throws on an unknown parent", async () => {
    await expect(
      loadTags(fakeGoaldyApi(), [{ name: "x", parentPath: "Nope" }]),
    ).rejects.toThrow("tag parent not found: Nope");
  });

  it("resolves parents from the pre-existing tree without re-creating them", async () => {
    const api = fakeGoaldyApi({
      tags: [{ id: "tag_1", parentId: null, name: "Food", path: "Food" }],
    });
    const r = await loadTags(api, [{ name: "Groceries", parentPath: "food" }]);
    const creates = api.calls.filter((c) => c.method === "createTag");
    expect(creates).toHaveLength(1);
    expect(creates[0].args[0]).toEqual({
      name: "Groceries",
      parentId: "tag_1",
    });
    expect(r.created).toBe(1);
  });
});
