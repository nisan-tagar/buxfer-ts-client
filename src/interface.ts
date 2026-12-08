export interface BuxferAccount {
  id: string;
  name?: string;
  balance?: number;
  bank?: string; // New property for the bank name
  // Additional properties related to accounts (e.g., currency, etc.)
  type?: "CREDIT CARD" | "CHECKING" | "SAVINGS" | "INVESTMENT" | "LOAN";
  lastSynced?: string;
  currency?: string;
  totalCreditLine?: number;
  // ...
}

export class GetTransactionsQueryParameters {
  accountId!: string;
  accountName!: string;
  tagId!: string;
  tagName!: string;
  // startDate AND endDate OR month: date can be specified as "10 feb 2008", or "2008-02-10". month can be specified as "feb08", "feb 08", or "feb 2008".
  startDate!: string;
  endDate!: string;
  month!: string;
  // budgetId OR budgetName
  budgetId!: string;
  budgetName!: string;
  // contactId OR contactName
  contactId!: string;
  contactName!: string;
  // groupId OR groupName
  groupId!: string;
  groupName!: string;
  status!: "pending" | "reconciled" | "cleared";
  page!: number;

  // Method to return a Record<string, any> from populated attributes
  getAttributesAsRecord(): Record<string, any> {
    return {
      accountId: this.accountId,
      accountName: this.accountName,
      tagId: this.tagId,
      tagName: this.tagName,
      startDate: this.startDate,
      endDate: this.endDate,
      month: this.month,
      budgetId: this.budgetId,
      budgetName: this.budgetName,
      contactId: this.contactId,
      contactName: this.contactName,
      groupId: this.groupId,
      groupName: this.groupName,
      status: this.status,
      page: this.page,
    };
  }
}

export interface ProcessedTransactions {
  deduplicatedTransactions: BuxferTransaction[];
  duplicatedTransactions: BuxferTransaction[];
  futureTransactions: BuxferTransaction[];
}

export interface AddTransactionsResponse {
  addedTransactionIds: string[];
  duplicatedTransactionIds: string[];
  ignoredTransactionIds: string[];
  transactionBatchSize: number;
  successfulBatches: number;
  failedBatches: number;
}

// TODO - Separate BuxferTransaction POST transaction_add vs GET transactions API payload object options
export interface BuxferTransaction {
  id?: number;
  description: string;
  amount: number;
  expenseAmount?: number;
  accountId?: number; // absent on two-sided/one-sided transfers in GET responses
  accountName?: string;
  fromAccountId?: string;
  toAccountId?: string;
  fromAccount?: {
    id: number;
    name: string;
  };
  toAccount?: {
    id: number;
    name: string;
  };
  date: string; // Format: "YYYY-MM-DD"
  tags?: string; // Comma-separated tag names
  tagNames?: string[];
  type:
    | "expense"
    | "income"
    | "refund"
    | "transfer"
    | "investment_buy"
    | "investment_sell"
    | "capital_gain"
    | "capital_loss"
    | "sharedBill"
    | "paidForFriend"
    | "settlement"
    | "investment purchase"
    | "investment sale"
    | "dividend";
  transactionType?: string;
  status: "cleared" | "pending" | "reconciled";
  // Parameters for type = sharedBill
  payers?: [
    {
      email: string;
      amount: number;
    },
  ];
  sharers?: [
    {
      email: string;
      amount: number;
    },
  ];
  isEvenSplit?: boolean;
  // Parameters for type = loan
  loanedBy?: "uid" | "email";
  borrowedBy?: "uid" | "email";
  //Parameters for type = paidForFriend
  paidBy?: "uid" | "email";
  paidFor?: "uid" | "email";
  isFutureDated?: boolean;
  isPending?: boolean;
}

export interface BuxferTag {
  id: string;
  name: string;
  parentId: string;
  relativeName?: string;
}

export interface BuxferBudget {
  id: number;
  budgetId: number;
  name: string;
  tagId: number;
  tag: { id: number; name: string; relativeName: string; parentId: number };
  limit: number;
  spent: number;
  balance: number;
  periodSize: number;
  periodUnit: "month" | "week" | "year";
  /** Display label ("Dec", "Nov - Dec 2026"); not meant to be parsed. */
  period: string;
  startDate: string;
  stopDate: string | null;
  type: 1 | 2;
  editMode: number;
  isRolledOver: 0 | 1;
  eventId: number | null;
}

export interface BuxferLoan {
  entity: string;
  type: string;
  balance: number;
  description: string;
}

export interface BuxferReminder {
  id: string;
  name: string;
  startDate: string;
  period: string;
  amount: number;
  accountId: string;
}

export interface BuxferGroup {
  id: string;
  name: string;
  consolidated: boolean;
  members: BuxferContact[];
}

export interface BuxferContact {
  id: string;
  name: string;
  email: boolean;
  balance: number;
}

// Rule engine types

export type RuleFilterField = "description" | "amount" | "date" | "account" | "type";

export type RuleFilterOperator =
  | "contains"
  | "contains_phrase"
  | "equals"
  | "starts_with"
  | "matches_wildcard"
  | "lt"
  | "gt"
  | "lte"
  | "gte";

export interface RuleFilter {
  field: RuleFilterField;
  operator: RuleFilterOperator;
  value: string;
}

export type RuleActionType =
  | "add_tags"
  | "set_description"
  | "remove_words_from_description"
  | "set_type"
  | "set_status"
  | "set_transfer_source_account"
  | "set_transfer_destination_account";

export interface RuleAction {
  type: RuleActionType;
  value: string;
}

export interface BuxferRule {
  id: string;
  filters: RuleFilter[];
  actions: RuleAction[];
  unmapped?: { filters: unknown[]; actions: unknown[] };
}
