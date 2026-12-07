import { format } from "date-fns";
import { BuxferAccountDetails, fetchAccountDetails } from "../apix/accounts";
import { axiosApixHttp } from "../apix/http";
import { fetchRules } from "../apix/rules";
import { WebSession, loginWebSession } from "../apix/session";
import { BuxferApiClient } from "../client/buxferApiClient";
import { BuxferAccount, BuxferRule } from "../interface";
import { Snapshot, SnapshotAccount } from "./snapshot";

const { version: packageVersion } = require("../../package.json") as {
  version: string;
};

export interface ExtractDeps {
  api: Pick<
    BuxferApiClient,
    "getAccounts" | "getTags" | "getBudgets" | "getAllTransactions"
  >;
  apix: {
    login: () => Promise<WebSession>;
    accounts: (s: WebSession) => Promise<BuxferAccountDetails[]>;
    rules: (s: WebSession) => Promise<BuxferRule[]>;
  };
  now: () => Date;
  libraryVersion: string;
  log: (line: string) => void;
}

export interface ExtractOptions {
  /** "YYYY-MM-DD"; when set, transactions are queried from this date until today. */
  from?: string;
}

export function mergeAccounts(
  api: BuxferAccount[],
  details: BuxferAccountDetails[],
): SnapshotAccount[] {
  return api.map((account) => ({
    ...account,
    details: details.find((d) => d.id === Number(account.id)) ?? null,
  }));
}

export function defaultCurrencyOf(accounts: SnapshotAccount[]): string | null {
  const account = accounts.find(
    (a) => a.details && a.details.currency === null,
  );
  return account?.currency ?? null;
}

export async function extractSnapshot(
  deps: ExtractDeps,
  opts: ExtractOptions,
): Promise<Snapshot> {
  const { api, apix } = deps;
  const apiAccounts = await api.getAccounts();
  const tags = await api.getTags();
  const budgets = await api.getBudgets();
  const now = deps.now();
  const params = opts.from
    ? { startDate: opts.from, endDate: format(now, "yyyy-MM-dd") }
    : undefined;
  const transactions = await api.getAllTransactions(params);

  const session = await apix.login();
  const details = await apix.accounts(session);
  const rules = await apix.rules(session);

  const accounts = mergeAccounts(apiAccounts, details);
  for (const account of accounts) {
    if (!account.details) {
      deps.log(`account ${account.id} (${account.name}) has no apix details`);
    }
  }
  for (const detail of details) {
    if (!apiAccounts.some((a) => Number(a.id) === detail.id)) {
      deps.log(`apix account ${detail.id} not in public API`);
    }
  }

  return {
    manifest: {
      pulledAt: now.toISOString(),
      range: opts.from ? { from: opts.from } : null,
      counts: {
        accounts: accounts.length,
        tags: tags.length,
        transactions: transactions.length,
        rules: rules.length,
        budgets: budgets.length,
      },
      libraryVersion: deps.libraryVersion,
      defaultCurrency: defaultCurrencyOf(accounts),
    },
    accounts,
    tags,
    transactions,
    rules,
    budgets,
  };
}

export function productionDeps(env: {
  BUXFER_EMAIL: string;
  BUXFER_PASSWORD: string;
}): ExtractDeps {
  const http = axiosApixHttp();
  return {
    api: new BuxferApiClient(env.BUXFER_EMAIL, env.BUXFER_PASSWORD),
    apix: {
      login: () => loginWebSession(env.BUXFER_EMAIL, env.BUXFER_PASSWORD, http),
      accounts: (s) => fetchAccountDetails(s, http),
      rules: (s) => fetchRules(s, http),
    },
    now: () => new Date(),
    libraryVersion: packageVersion,
    log: (line) => console.error(line),
  };
}
