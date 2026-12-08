import { SnapshotTag } from "../snapshot";
import { GoaldyTag } from "../goaldy/api";

const SEP = " / ";
export const MARKER_TAG = "added-by-moneyman-etl";

/** True for the moneyman marker tag, whatever its case or padding. */
export function isMarkerTag(name: string): boolean {
  return name.trim().toLowerCase() === MARKER_TAG;
}

export interface TagPaths {
  byId: Map<string, string>;
  byName: Map<string, string[]>;
}

/** Trim each `/`-separated segment, lower-case, join with " / ". */
export function normalizeTagPath(path: string): string {
  return path
    .split("/")
    .map((s) => s.trim().toLowerCase())
    .join(SEP);
}

const isRoot = (parentId: unknown, byId: Map<string, SnapshotTag>): boolean =>
  parentId === null ||
  parentId === undefined ||
  String(parentId) === "-1" ||
  !byId.has(String(parentId));

/** Tags grouped by parent id (roots under `null`), in input order. */
function childrenOf(tags: SnapshotTag[]): Map<string | null, SnapshotTag[]> {
  const byId = new Map(tags.map((t) => [String(t.id), t]));
  const children = new Map<string | null, SnapshotTag[]>();
  for (const t of tags) {
    const key = isRoot(t.parentId, byId) ? null : String(t.parentId);
    const list = children.get(key) ?? [];
    list.push(t);
    children.set(key, list);
  }
  return children;
}

/** Depth-first walk in tree order, with each tag's path; guards against cycles. */
function walk(
  tags: SnapshotTag[],
  visit: (tag: SnapshotTag, path: string, parentPath: string | null) => void,
): void {
  const children = childrenOf(tags);
  const seen = new Set<string>();
  const go = (parent: string | null, parentPath: string | null) => {
    for (const t of children.get(parent) ?? []) {
      const id = String(t.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const leaf = t.relativeName ?? t.name;
      const path = parentPath === null ? leaf : parentPath + SEP + leaf;
      visit(t, path, parentPath);
      go(id, path);
    }
  };
  go(null, null);
}

export function tagPaths(tags: SnapshotTag[]): TagPaths {
  const byId = new Map<string, string>();
  const byName = new Map<string, string[]>();
  walk(tags, (t, path) => {
    byId.set(String(t.id), path);
    byName.set(t.name, [...(byName.get(t.name) ?? []), path]);
  });
  return { byId, byName };
}

export function pathsForTagNames(
  names: string[],
  paths: TagPaths,
): { paths: string[]; ambiguous: string[]; unknown: string[] } {
  const out = {
    paths: [] as string[],
    ambiguous: [] as string[],
    unknown: [] as string[],
  };
  for (const name of new Set(names)) {
    if (isMarkerTag(name)) continue;
    const found = paths.byName.get(name) ?? [];
    if (found.length === 1) out.paths.push(found[0]);
    else if (found.length > 1) out.ambiguous.push(name);
    else out.unknown.push(name);
  }
  return out;
}

export function planTagTree(
  buxfer: SnapshotTag[],
  goaldy: GoaldyTag[],
): { name: string; parentPath: string | null }[] {
  const have = new Set(goaldy.map((g) => normalizeTagPath(g.path)));
  const plan: { name: string; parentPath: string | null }[] = [];
  walk(buxfer, (t, path, parentPath) => {
    if (!have.has(normalizeTagPath(path))) {
      plan.push({ name: t.relativeName ?? t.name, parentPath });
    }
  });
  return plan;
}
