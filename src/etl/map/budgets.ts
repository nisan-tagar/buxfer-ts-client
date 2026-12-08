import { BuxferBudget } from "../../interface";
import { GoaldyTag } from "../goaldy/api";
import { normalizeTagPath, TagPaths } from "./tags";

export type BudgetPeriod =
  | "monthly"
  | "weekly"
  | "biweekly"
  | "bimonthly"
  | "quarterly"
  | "annually";

const PERIODS = new Map<string, BudgetPeriod>([
  ["1 month", "monthly"],
  ["1 week", "weekly"],
  ["2 week", "biweekly"],
  ["2 month", "bimonthly"],
  ["3 month", "quarterly"],
  ["1 year", "annually"],
]);

const TYPES = new Map<number, "expense" | "income">([
  [1, "expense"],
  [2, "income"],
]);

export interface MappedBudget {
  tagId: string;
  amount: number;
  currency: string;
  period: string;
  type: "expense" | "income";
}

export interface SkippedBudget {
  buxferId: string;
  reason: string;
}

/**
 * Maps Buxfer budgets onto Goaldy leaf tags. A budget has exactly one tag
 * (`tagId`); it is mapped only when that tag's path is a Goaldy leaf
 * (`goaldyLeafPaths`, normalised) with a Goaldy tag, the limit is positive and
 * the period is supported; everything else is skipped with a reason.
 */
export function mapBudgets(
  budgets: BuxferBudget[],
  tags: TagPaths,
  goaldyTags: GoaldyTag[],
  goaldyLeafPaths: Set<string>,
  defaultCurrency: string,
  today: string = new Date().toISOString().slice(0, 10),
): { set: MappedBudget[]; skipped: SkippedBudget[] } {
  const leaves = new Set([...goaldyLeafPaths].map(normalizeTagPath));
  const idByPath = new Map(
    goaldyTags.map((g) => [normalizeTagPath(g.path), g.id]),
  );
  const set: MappedBudget[] = [];
  const skipped: SkippedBudget[] = [];

  for (const budget of budgets) {
    const skip = (reason: string) =>
      skipped.push({ buxferId: String(budget.id), reason });

    // Buxfer budget type 1 = expense, 2 = income.
    const type = TYPES.get(budget.type);
    if (type === undefined) {
      skip(`unsupported budget type ${budget.type}`);
      continue;
    }
    if (budget.stopDate !== null && budget.stopDate < today) {
      skip("ended");
      continue;
    }
    const found = tags.byId.get(String(budget.tagId));
    if (found === undefined) {
      skip("unknown tag");
      continue;
    }
    const path = normalizeTagPath(found);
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

    const unit = String(budget.periodUnit).trim().toLowerCase();
    const period = PERIODS.get(`${budget.periodSize} ${unit}`);
    if (period === undefined) {
      skip(`unsupported period ${budget.periodSize} ${budget.periodUnit}`);
      continue;
    }

    set.push({ tagId, amount, currency: defaultCurrency, period, type });
  }

  return { set, skipped };
}
