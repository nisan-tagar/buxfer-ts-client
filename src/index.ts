import { extractRules } from "./apix/rules";

export {
  BuxferTransaction,
  AddTransactionsResponse,
  BuxferAccount,
  BuxferRule,
  BuxferTag,
  BuxferBudget,
  RuleFilter,
  RuleAction,
  RuleFilterField,
  RuleFilterOperator,
  RuleActionType,
  GetTransactionsQueryParameters,
} from "./interface";

export { BuxferApiClient, BuxferPagingError } from "./client/buxferApiClient";
export { ApixLoginError } from "./apix/session";
export { ApixRequestError } from "./apix/get";
export { extractRules } from "./apix/rules";
/** @deprecated Use extractRules. */
export const scrapeAllRules = extractRules;
export { applyRules } from "./rules/ruleEngine";
export { extractSnapshot, productionDeps } from "./etl/extract";
export type { ExtractDeps, ExtractOptions } from "./etl/extract";
export {
  writeSnapshot,
  readSnapshot,
  resolveSnapshotDir,
  snapshotDirName,
} from "./etl/snapshot";
export type {
  Snapshot,
  SnapshotAccount,
  SnapshotManifest,
} from "./etl/snapshot";
export type { BuxferAccountDetails } from "./apix/accounts";
export { loadSnapshot } from "./etl/load/load";
export { GoaldyClient, GoaldyHttpError } from "./etl/goaldy/client";
export { RefusalError } from "./etl/load/resolveAccounts";
export { renderReport } from "./etl/load/report";
export type { LoadReport } from "./etl/load/report";
