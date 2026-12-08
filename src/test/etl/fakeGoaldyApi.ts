import {
  BalanceResult,
  GoaldyAccount,
  GoaldyApi,
  GoaldyTag,
  IngestItem,
  IngestResult,
} from "../../etl/goaldy/api";
import { GoaldyHttpError } from "../../etl/goaldy/client";

export interface FakeTx {
  id: string;
  accountId: string;
  date: string;
  amount: number;
  currency: string;
  description: string;
  tags: string[];
  adjustmentKind?: "opening" | "balance";
  reconciled?: boolean;
}

export interface FakeState {
  accounts: GoaldyAccount[];
  archived: Set<string>;
  tags: GoaldyTag[];
  transactions: Map<string, FakeTx[]>;
  pairs: { a: string; b: string }[];
  valuations: Map<string, number>;
  budgets: Map<
    string,
    {
      amount: number;
      currency: string;
      period: string;
      type: "expense" | "income" | null;
    }
  >;
}

export type FakeGoaldyApi = GoaldyApi & {
  state: FakeState;
  calls: { method: string; args: unknown[] }[];
  /** The `call`-th (1-based) invocation of `method` throws a GoaldyHttpError. */
  failAt?: { method: string; call: number; status: number };
};

const VALUED_TYPES = new Set([
  "investment",
  "retirement",
  "real_estate",
  "loan",
]);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function fakeGoaldyApi(
  seed: { accounts?: GoaldyAccount[]; tags?: GoaldyTag[] } = {},
): FakeGoaldyApi {
  const state: FakeState = {
    accounts: [...(seed.accounts ?? [])],
    archived: new Set(),
    tags: [...(seed.tags ?? [])],
    transactions: new Map(),
    pairs: [],
    valuations: new Map(),
    budgets: new Map(),
  };
  const calls: FakeGoaldyApi["calls"] = [];
  let accSeq = state.accounts.length;
  let tagSeq = state.tags.length;
  let txSeq = 0;
  const counts = new Map<string, number>();

  const api: FakeGoaldyApi = {
    state,
    calls,
  } as FakeGoaldyApi;

  const enter = (method: string, args: unknown[]) => {
    calls.push({ method, args });
    const n = (counts.get(method) ?? 0) + 1;
    counts.set(method, n);
    const f = api.failAt;
    if (f && f.method === method && f.call === n) {
      throw new GoaldyHttpError(method, `/fake/${method}`, f.status, {
        error: "injected",
      });
    }
  };

  const keyOf = (accountId: string, i: IngestItem) =>
    [
      accountId,
      i.date,
      i.amount,
      i.currency ?? "ILS",
      (i.description ?? "").trim().toLowerCase(),
    ].join("\u0001");
  const keyOfTx = (t: FakeTx) =>
    [
      t.accountId,
      t.date,
      t.amount,
      t.currency,
      t.description.trim().toLowerCase(),
    ].join("\u0001");
  const allTx = () => [...state.transactions.values()].flat();
  const store = (t: FakeTx) => {
    const k = keyOfTx(t);
    state.transactions.set(k, [...(state.transactions.get(k) ?? []), t]);
  };
  const findTx = (id: string) => allTx().find((t) => t.id === id);
  const accountCurrency = (id: string) =>
    state.accounts.find((a) => a.id === id)?.currency ?? "ILS";
  const pathOf = (t: GoaldyTag): string => {
    const p = state.tags.find((x) => x.id === t.parentId);
    return p ? `${pathOf(p)} / ${t.name}` : t.name;
  };

  Object.assign(api, {
    async listAccounts() {
      enter("listAccounts", []);
      return state.accounts.map((a) => ({
        ...a,
        isClosed: state.archived.has(a.id),
      }));
    },
    async createAccount(a: Parameters<GoaldyApi["createAccount"]>[0]) {
      enter("createAccount", [a]);
      const acc: GoaldyAccount = {
        id: `acc_${++accSeq}`,
        name: a.name,
        type: a.type,
        currency: a.currency,
        accountNumber: a.accountNumber,
        isClosed: false,
      };
      state.accounts.push(acc);
      return acc;
    },
    async patchAccount(id: string, patch: { accountNumber?: string }) {
      enter("patchAccount", [id, patch]);
      const acc = state.accounts.find((a) => a.id === id);
      if (!acc) throw new GoaldyHttpError("PATCH", id, 404, null);
      if (patch.accountNumber !== undefined) {
        acc.accountNumber = patch.accountNumber;
      }
      return acc;
    },
    async archiveAccount(id: string) {
      enter("archiveAccount", [id]);
      state.archived.add(id);
    },
    async tagTree() {
      enter("tagTree", []);
      return state.tags.map((t) => ({ ...t, path: pathOf(t) }));
    },
    async createTag(t: { name: string; parentId: string | null }) {
      enter("createTag", [t]);
      const tag: GoaldyTag = {
        id: `tag_${++tagSeq}`,
        parentId: t.parentId,
        name: t.name,
        path: "",
      };
      state.tags.push(tag);
      tag.path = pathOf(tag);
      return { ...tag };
    },
    async ingest(
      items: IngestItem[],
      options: { onExisting: { tags: "keep" | "replace" } },
    ): Promise<IngestResult> {
      enter("ingest", [items, options]);
      const res: IngestResult = {
        created: 0,
        skipped: 0,
        toReconcile: 0,
        errors: [],
        warnings: [],
        ids: [],
        transfers: {
          linked: 0,
          toReview: 0,
          ambiguous: 0,
          orphans: 0,
          placeholdersReplaced: 0,
          hinted: { linked: 0, alreadyLinked: 0, unresolved: [] },
        },
      };
      const seen = new Map<string, number>();
      const groups = new Map<string, string[]>();
      items.forEach((it, i) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(it.date ?? "")) {
          res.errors.push({ index: i, message: "invalid date" });
          res.ids.push(null);
          return;
        }
        if (!it.amount) {
          res.errors.push({ index: i, message: "zero amount" });
          res.ids.push(null);
          return;
        }
        const item = {
          ...it,
          currency: it.currency ?? accountCurrency(it.account_id),
        };
        const k = keyOf(it.account_id, item);
        const n = (seen.get(k) ?? 0) + 1;
        seen.set(k, n);
        const existing = state.transactions.get(k) ?? [];
        let tx: FakeTx;
        if (existing.length >= n) {
          tx = existing[n - 1];
          res.skipped++;
          if (
            options.onExisting.tags === "replace" &&
            (it.tags?.length ?? 0) >= 1
          ) {
            tx.tags = [...(it.tags ?? [])];
          }
        } else {
          tx = {
            id: `tx_${++txSeq}`,
            accountId: it.account_id,
            date: it.date,
            amount: it.amount,
            currency: item.currency,
            description: it.description ?? "",
            tags: [...(it.tags ?? [])],
            adjustmentKind: it.adjustmentKind,
          };
          store(tx);
          res.created++;
        }
        res.ids.push(tx.id);
        if (it.transfer) {
          groups.set(it.transfer.group, [
            ...(groups.get(it.transfer.group) ?? []),
            tx.id,
          ]);
        }
      });
      const hinted = res.transfers.hinted!;
      for (const [group, ids] of groups) {
        if (ids.length !== 2) {
          hinted.unresolved.push({ group, reason: "group-size" });
          continue;
        }
        const [a, b] = ids;
        const paired = state.pairs.some(
          (p) => (p.a === a && p.b === b) || (p.a === b && p.b === a),
        );
        if (paired) hinted.alreadyLinked++;
        else if (findTx(a)?.reconciled || findTx(b)?.reconciled) {
          hinted.unresolved.push({ group, reason: "reconciled" });
        } else if (
          state.pairs.some((p) => [p.a, p.b].some((x) => x === a || x === b))
        ) {
          hinted.unresolved.push({ group, reason: "already-paired" });
        } else {
          state.pairs.push({ a, b });
          hinted.linked++;
        }
      }
      return res;
    },
    async putBalance(
      accountId: string,
      obs: Parameters<GoaldyApi["putBalance"]>[1],
    ): Promise<BalanceResult> {
      enter("putBalance", [accountId, obs]);
      const acc = state.accounts.find((a) => a.id === accountId);
      if (!acc) throw new GoaldyHttpError("PUT", accountId, 404, null);
      if (VALUED_TYPES.has(acc.type)) {
        const k = `${accountId}|${obs.asOfDate}`;
        const prev = state.valuations.get(k);
        state.valuations.set(k, obs.value);
        return {
          basis: "valuation",
          outcome:
            prev === undefined
              ? "created"
              : prev === obs.value
                ? "unchanged"
                : "updated",
          valuationId: k,
        };
      }
      const rows = allTx().filter((t) => t.accountId === accountId);
      const sum = round2(rows.reduce((s, t) => s + t.amount, 0));
      if (sum === round2(obs.value)) {
        return { basis: "ledger", method: "adjustment", delta: 0, txId: null };
      }
      const method = rows.some((t) => t.adjustmentKind)
        ? "adjustment"
        : "opening";
      const delta = round2(obs.value - sum);
      const tx: FakeTx = {
        id: `tx_${++txSeq}`,
        accountId,
        date: obs.asOfDate,
        amount: delta,
        currency: acc.currency,
        description:
          method === "opening" ? "Opening balance" : "Balance adjustment",
        tags: [],
        adjustmentKind: method === "opening" ? "opening" : "balance",
      };
      store(tx);
      return { basis: "ledger", method, delta, txId: tx.id };
    },
    async putValuations(
      accountId: string,
      rows: { asOfDate: string; value: number }[],
    ) {
      enter("putValuations", [accountId, rows]);
      const out = { created: 0, updated: 0, unchanged: 0 };
      for (const r of rows) {
        const k = `${accountId}|${r.asOfDate}`;
        const prev = state.valuations.get(k);
        state.valuations.set(k, r.value);
        if (prev === undefined) out.created++;
        else if (prev === r.value) out.unchanged++;
        else out.updated++;
      }
      return out;
    },
    async getBudget(tagId: string) {
      enter("getBudget", [tagId]);
      return state.budgets.get(tagId) ?? null;
    },
    async putBudget(tagId: string, b: Parameters<GoaldyApi["putBudget"]>[1]) {
      enter("putBudget", [tagId, b]);
      state.budgets.set(tagId, {
        amount: b.amount,
        currency: b.currency,
        period: b.period,
        type: b.type,
      });
    },
    async deleteFinancialData() {
      enter("deleteFinancialData", []);
      state.transactions.clear();
      state.accounts = [];
      state.archived.clear();
      state.tags = [];
      state.pairs = [];
      state.valuations.clear();
      state.budgets.clear();
    },
  } satisfies Omit<GoaldyApi, never>);
  return api;
}
