import { BuxferBudget } from "../../interface";
import { GoaldyTag } from "../goaldy/api";
import { normalizeTagPath, TagPaths } from "./tags";

export type BudgetPeriod =
  | "monthly"
  | "weekly"
  | "biweekly"
  | "quarterly"
  | "annually";

const PERIODS = new Map<string, BudgetPeriod>([
  ["1 month", "monthly"],
  ["monthly", "monthly"],
  ["1 week", "weekly"],
  ["weekly", "weekly"],
  ["2 weeks", "biweekly"],
  ["biweekly", "biweekly"],
  ["3 months", "quarterly"],
  ["quarterly", "quarterly"],
  ["1 year", "annually"],
  ["annually", "annually"],
  ["yearly", "annually"],
]);

export interface MappedBudget {
  tagId: string;
  amount: number;
  currency: string;
  period: string;
}

export interface SkippedBudget {
  buxferId: string;
  reason: string;
}

/**
 * Maps Buxfer budgets onto Goaldy leaf tags. A budget is mapped only when it
 * names exactly one Buxfer tag whose path is a Goaldy leaf (`goaldyLeafPaths`,
 * normalised) and that path has a Goaldy tag; everything else is skipped with a reason.
 */
export function mapBudgets(
  budgets: BuxferBudget[],
  tags: TagPaths,
  goaldyTags: GoaldyTag[],
  goaldyLeafPaths: Set<string>,
  defaultCurrency: string,
): { set: MappedBudget[]; skipped: SkippedBudget[] } {
  const leaves = new Set([...goaldyLeafPaths].map(normalizeTagPath));
  const idByPath = new Map(
    goaldyTags.map((g) => [normalizeTagPath(g.path), g.id]),
  );
  const set: MappedBudget[] = [];
  const skipped: SkippedBudget[] = [];

  for (const budget of budgets) {
    const skip = (reason: string) =>
      skipped.push({ buxferId: budget.id, reason });

    const names = budget.tags
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    if (names.length > 1) {
      skip("several tags");
      continue;
    }
    const found = names.length === 1 ? (tags.byName.get(names[0]) ?? []) : [];
    if (found.length === 0) {
      skip("unknown tag");
      continue;
    }
    if (found.length > 1) {
      skip("ambiguous tag");
      continue;
    }

    const path = normalizeTagPath(found[0]);
    if (!leaves.has(path)) {
      skip("not a leaf");
      continue;
    }
    const tagId = idByPath.get(path);
    if (tagId === undefined) {
      skip("unknown tag");
      continue;
    }

    const amount = Number(budget.limit);
    if (!Number.isFinite(amount) || amount <= 0) {
      skip(`invalid limit ${budget.limit}`);
      continue;
    }

    const period = PERIODS.get(budget.period.trim().toLowerCase());
    if (period === undefined) {
      skip(`unsupported period ${budget.period}`);
      continue;
    }

    set.push({ tagId, amount, currency: defaultCurrency, period });
  }

  return { set, skipped };
}
