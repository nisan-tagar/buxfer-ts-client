import { extractRules } from "./apix/rules";

export {
  BuxferTransaction,
  AddTransactionsResponse,
  BuxferAccount,
  BuxferRule,
  RuleFilter,
  RuleAction,
  RuleFilterField,
  RuleFilterOperator,
  RuleActionType,
  GetTransactionsQueryParameters,
} from "./interface";

export { BuxferApiClient } from "./client/buxferApiClient";
export { extractRules } from "./apix/rules";
/** @deprecated Use extractRules. */
export const scrapeAllRules = extractRules;
export { applyRules } from "./rules/ruleEngine";
