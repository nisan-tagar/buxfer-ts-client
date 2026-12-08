import { EtlConfig } from "../config";
import { EtlStep } from "../args";
import { GoaldyApi, GoaldyTag } from "../goaldy/api";
import { absentAccounts, AccountAction, planAccounts } from "../map/accounts";
import { balancePlan } from "../map/balances";
import { mapBudgets } from "../map/budgets";
import {
  isMarkerTag,
  normalizeTagPath,
  planTagTree,
  tagPaths,
} from "../map/tags";
import { mapTransactions } from "../map/transactions";
import { Snapshot } from "../snapshot";
import { loadBalances } from "./loadBalances";
import { loadBudgets } from "./loadBudgets";
import { loadTags } from "./loadTags";
import { loadTransactions } from "./loadTransactions";
import { LoadReport } from "./report";
import {
  executeAccountPlan,
  RefusalError,
  refusalsOf,
} from "./resolveAccounts";

export interface LoadOptions {
  dryRun: boolean;
  reset: boolean;
  tags: "keep" | "replace" | "none";
  skip: Set<EtlStep>;
  log: (line: string) => void;
}

const BATCH_SIZE = 500;
const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

function describeAction(a: AccountAction): string {
  switch (a.kind) {
    case "create":
      return "create";
    case "skip":
      return "skip";
    case "absent":
      return `absent from Buxfer (${a.rows} rows): add to config.etl.jsonc`;
    case "refuse":
      return `refuse (${a.reason})`;
    default:
      return `${a.kind} ${a.goaldyId}`;
  }
}

/** Leaf = a tree tag that no other tag names as its parent. */
function leafPaths(tree: GoaldyTag[]): Set<string> {
  const parents = new Set(tree.map((t) => t.parentId));
  return new Set(
    tree.filter((t) => !parents.has(t.id)).map((t) => normalizeTagPath(t.path)),
  );
}

export async function loadSnapshot(
  api: GoaldyApi,
  snapshot: Snapshot,
  config: EtlConfig,
  opts: LoadOptions,
): Promise<LoadReport> {
  const { dryRun, log } = opts;

  if (opts.reset && !dryRun) {
    // A refusal aborts before any write, so check against the current
    // accounts before the wipe destroys them.
    const refused = refusalsOf(
      planAccounts(
        snapshot.accounts,
        await api.listAccounts(),
        config.accounts,
        absentAccounts(snapshot),
      ),
    );
    if (refused.length > 0) throw new RefusalError(refused);
    await api.deleteFinancialData();
  }
  if (opts.reset && dryRun) log("would reset: DELETE /api/data");

  // Accounts
  const goaldyAccounts = await api.listAccounts();
  const absent = absentAccounts(snapshot);
  const actions = planAccounts(
    snapshot.accounts,
    goaldyAccounts,
    config.accounts,
    absent,
  );
  const nameOf = new Map(
    snapshot.accounts.map((a) => [String(a.id), a.name ?? String(a.id)]),
  );
  for (const a of absent) nameOf.set(a.id, a.name ?? `Buxfer account ${a.id}`);
  // Absent accounts have no Buxfer currency: take it from the owner's mapping.
  const absentCurrency = new Map<string, string>();
  for (const a of actions) {
    if (!absent.some((x) => x.id === a.buxferId)) continue;
    if (a.kind === "create") absentCurrency.set(a.buxferId, a.account.currency);
    else if (a.kind === "matched-by-override" || a.kind === "matched-by-name") {
      const g = goaldyAccounts.find((x) => x.id === a.goaldyId);
      if (g) absentCurrency.set(a.buxferId, g.currency);
    }
  }
  let accountMap: Map<string, string>;
  let accountsReport: LoadReport["accounts"];
  const goaldyTypeOf = new Map<string, string>();
  if (dryRun) {
    accountsReport = {
      matchedByNumber: 0,
      matchedByName: 0,
      matchedByOverride: 0,
      created: 0,
      skipped: 0,
      refused: [],
      warnings: [],
      absent: [],
    };
    accountMap = new Map();
    for (const g of goaldyAccounts) goaldyTypeOf.set(g.id, g.type);
    log("Account resolution");
    for (const a of actions) {
      if (a.kind === "absent") {
        log(
          `  absent from Buxfer: ${a.buxferId} "${a.name ?? ""}" (${a.rows} rows)`,
        );
      } else {
        log(`  ${nameOf.get(a.buxferId)} -> ${describeAction(a)}`);
      }
      if ("warning" in a && a.warning !== undefined) {
        accountsReport.warnings.push(a.warning);
        log(`  warning: ${a.warning}`);
      }
      if (a.kind === "absent") {
        accountsReport.absent.push({
          buxferId: a.buxferId,
          name: a.name,
          rows: a.rows,
        });
        continue;
      }
      if (a.kind === "matched-by-number") accountsReport.matchedByNumber++;
      else if (a.kind === "matched-by-name") accountsReport.matchedByName++;
      else if (a.kind === "matched-by-override") {
        accountsReport.matchedByOverride++;
      } else if (a.kind === "skip") accountsReport.skipped++;
      else if (a.kind === "create") {
        accountsReport.created++;
        const id = `dry:${a.buxferId}`;
        accountMap.set(a.buxferId, id);
        goaldyTypeOf.set(id, a.account.type);
        continue;
      }
      if ("goaldyId" in a) accountMap.set(a.buxferId, a.goaldyId);
    }
    const refused = refusalsOf(actions);
    if (refused.length > 0) throw new RefusalError(refused);
  } else {
    const r = await executeAccountPlan(api, actions);
    accountMap = r.map;
    accountsReport = r.report;
    for (const g of await api.listAccounts()) goaldyTypeOf.set(g.id, g.type);
  }

  // Tags
  const existingTree = await api.tagTree();
  const tagPlan = planTagTree(snapshot.tags, existingTree);
  let tree: GoaldyTag[];
  let tagsCreated: number;
  if (dryRun) {
    const existing = existingTree;
    tree = [...existing];
    const idByPath = new Map(
      existing.map((t) => [normalizeTagPath(t.path), t.id]),
    );
    const toCreate = tagPlan.filter((e) => !isMarkerTag(e.name));
    for (const e of toCreate) {
      const path =
        e.parentPath === null ? e.name : `${e.parentPath} / ${e.name}`;
      const id = `dry:${normalizeTagPath(path)}`;
      tree.push({
        id,
        name: e.name,
        path,
        parentId:
          e.parentPath === null
            ? null
            : (idByPath.get(normalizeTagPath(e.parentPath)) ?? null),
      });
      idByPath.set(normalizeTagPath(path), id);
      log(`  would create tag: ${path}`);
    }
    tagsCreated = toCreate.length;
  } else {
    const r = await loadTags(api, tagPlan);
    tree = r.tree;
    tagsCreated = r.created;
  }
  const paths = tagPaths(snapshot.tags);

  // Mapping
  const mapped = mapTransactions(snapshot, accountMap, goaldyTypeOf, paths, {
    batchSize: BATCH_SIZE,
    absentCurrency,
    tagsMode: opts.tags,
  });
  const withheld: Record<string, number> = {};
  for (const w of mapped.withheld) {
    withheld[w.reason] = (withheld[w.reason] ?? 0) + 1;
  }

  // Transactions
  const empty = (): Awaited<ReturnType<typeof loadTransactions>> => ({
    created: 0,
    skipped: 0,
    errors: [],
    warnings: 0,
    toReconcile: 0,
    withheld: {},
    untaggedAmbiguous: 0,
    transfers: {
      hintedLinked: 0,
      alreadyLinked: 0,
      unresolved: [],
      matcherToReview: 0,
    },
  });
  let tx = empty();
  const planned = mapped.batches.reduce((s, b) => s + b.length, 0);
  if (opts.skip.has("transactions")) {
    log("skipping transactions");
  } else if (dryRun) {
    tx.created = planned;
    log(`transactions: ${planned} items in ${mapped.batches.length} batches`);
  } else {
    tx = await loadTransactions(
      api,
      mapped.batches,
      opts.tags === "none" ? "keep" : opts.tags,
    );
  }
  const { transfers, ...txRest } = tx;
  const transactions: LoadReport["transactions"] = {
    ...txRest,
    withheld,
    untaggedAmbiguous: mapped.untaggedAmbiguous,
  };
  if (dryRun) {
    for (const [reason, n] of Object.entries(withheld)) {
      log(`  withheld ${reason}: ${n}`);
    }
  }

  // Balances
  let balances: LoadReport["balances"] = [];
  let valuations: LoadReport["valuations"] = [];
  if (!opts.skip.has("balances")) {
    const plan = balancePlan(snapshot, accountMap, goaldyTypeOf, mapped);
    for (const s of plan.skipped)
      log(`balance skipped ${s.goaldyId}: ${s.reason}`);
    if (dryRun) {
      const loadedSum = new Map<string, number>();
      for (const batch of mapped.batches) {
        for (const i of batch) {
          loadedSum.set(
            i.account_id,
            (loadedSum.get(i.account_id) ?? 0) + i.amount,
          );
        }
      }
      balances = plan.balances.map((b) => {
        log(
          `  ${b.goaldyId}: Buxfer balance ${b.buxferBalance} / loaded sum ${round2(loadedSum.get(b.goaldyId) ?? 0)} / expected adjustment ${round2(b.value - (loadedSum.get(b.goaldyId) ?? 0))} / withheld ${b.withheldSum}`,
        );
        return {
          goaldyId: b.goaldyId,
          basis: "ledger" as const,
          outcome: "planned",
          buxferBalance: b.buxferBalance,
          withheldSum: b.withheldSum,
        };
      });
      valuations = plan.valuations.map((v) => {
        log(`  ${v.goaldyId}: ${v.rows.length} valuation points`);
        return {
          goaldyId: v.goaldyId,
          created: v.rows.length,
          updated: 0,
          unchanged: 0,
        };
      });
    } else {
      ({ balances, valuations } = await loadBalances(api, plan));
    }
  } else {
    log("skipping balances");
  }

  // Budgets
  let budgets: LoadReport["budgets"] = { set: 0, unchanged: 0, skipped: [] };
  if (!opts.skip.has("budgets")) {
    const currency = snapshot.manifest.defaultCurrency;
    if (currency === null) {
      budgets.skipped = (snapshot.budgets ?? []).map((b) => ({
        buxferId: String(b.id),
        reason: "no default currency",
      }));
    } else {
      const m = mapBudgets(
        snapshot.budgets ?? [],
        paths,
        tree,
        leafPaths(tree),
        currency,
      );
      if (dryRun) {
        let set = 0;
        let unchanged = 0;
        for (const b of m.set) {
          const cur = b.tagId.startsWith("dry:")
            ? null
            : await api.getBudget(b.tagId);
          if (
            cur !== null &&
            cur.amount === b.amount &&
            cur.currency === b.currency &&
            cur.period === b.period &&
            cur.type === b.type
          ) {
            unchanged++;
          } else set++;
        }
        budgets = { set, unchanged, skipped: m.skipped };
      } else {
        budgets = await loadBudgets(api, m);
      }
    }
    if (dryRun) {
      log(`budgets: ${budgets.set} to set, ${budgets.skipped.length} skipped`);
    }
  } else {
    log("skipping budgets");
  }

  return {
    accounts: accountsReport,
    tags: { created: tagsCreated },
    transactions,
    transfers,
    balances,
    valuations,
    budgets,
  };
}
