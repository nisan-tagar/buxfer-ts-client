import { GoaldyApi, GoaldyTag } from "../goaldy/api";
import { isMarkerTag, normalizeTagPath } from "../map/tags";

export async function loadTags(
  api: GoaldyApi,
  plan: { name: string; parentPath: string | null }[],
): Promise<{ created: number; tree: GoaldyTag[] }> {
  const ids = new Map<string, string>();
  for (const t of await api.tagTree()) ids.set(normalizeTagPath(t.path), t.id);
  let created = 0;
  for (const entry of plan) {
    if (isMarkerTag(entry.name)) continue;
    let parentId: string | null = null;
    if (entry.parentPath !== null) {
      const found = ids.get(normalizeTagPath(entry.parentPath));
      if (found === undefined) {
        throw new Error(`tag parent not found: ${entry.parentPath}`);
      }
      parentId = found;
    }
    const tag = await api.createTag({ name: entry.name, parentId });
    const path =
      entry.parentPath === null
        ? entry.name
        : `${entry.parentPath} / ${entry.name}`;
    ids.set(normalizeTagPath(path), tag.id);
    created++;
  }
  return { created, tree: await api.tagTree() };
}
