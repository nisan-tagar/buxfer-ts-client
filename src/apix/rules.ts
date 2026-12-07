import {
  BuxferRule,
  RuleAction,
  RuleActionType,
  RuleFilter,
  RuleFilterField,
  RuleFilterOperator,
} from "../interface";
import {
  ApixHttp,
  APIX_BASE_URL,
  APIX_USER_AGENT,
  axiosApixHttp,
} from "./http";
import { ApixPage, fetchAllItems } from "./paging";
import { loginWebSession, WebSession } from "./session";

export interface ApixRuleFilter {
  filter: string;
  matchType: string;
  value: unknown;
  valueForDisplay?: string;
}

export interface ApixRuleAction {
  action: string;
  value: unknown;
  valueForDisplay?: string;
}

export interface ApixRule {
  id: number;
  data: { filters: ApixRuleFilter[]; actions: ApixRuleAction[] };
}

type TextSource = "value" | "valueForDisplay";

// Keyed by "<filter>:<matchType>".
const FILTER_MAP: Record<
  string,
  { field: RuleFilterField; operator: RuleFilterOperator; text: TextSource }
> = {
  "description:phrase": {
    field: "description",
    operator: "contains_phrase",
    text: "value",
  },
  "description:contains_text": {
    field: "description",
    operator: "contains",
    text: "value",
  },
  "account:equal": {
    field: "account",
    operator: "equals",
    text: "valueForDisplay",
  },
  "transaction_type:equal": {
    field: "type",
    operator: "equals",
    text: "valueForDisplay",
  },
  "amount:equal": { field: "amount", operator: "equals", text: "value" },
  "amount:lt": { field: "amount", operator: "lt", text: "value" },
  "amount:gt": { field: "amount", operator: "gt", text: "value" },
  "amount:lte": { field: "amount", operator: "lte", text: "value" },
  "amount:gte": { field: "amount", operator: "gte", text: "value" },
  "date:equal": { field: "date", operator: "equals", text: "value" },
  "date:lt": { field: "date", operator: "lt", text: "value" },
  "date:gt": { field: "date", operator: "gt", text: "value" },
};

const ACTION_TYPE_MAP: Record<string, RuleActionType> = {
  tag_add: "add_tags",
  description_edit: "set_description",
  type_edit: "set_type",
  status_edit: "set_status",
  transfer_set_source: "set_transfer_source_account",
  transfer_set_destination: "set_transfer_destination_account",
};

function mapFilter(raw: ApixRuleFilter): RuleFilter | undefined {
  const entry = FILTER_MAP[`${raw.filter}:${raw.matchType}`];
  if (!entry) return undefined;
  const value =
    entry.text === "valueForDisplay"
      ? (raw.valueForDisplay ?? String(raw.value))
      : String(raw.value);
  return { field: entry.field, operator: entry.operator, value };
}

function mapAction(raw: ApixRuleAction): RuleAction | undefined {
  const type = ACTION_TYPE_MAP[raw.action];
  if (!type) return undefined;
  switch (raw.action) {
    case "tag_add":
      return {
        type,
        value: (raw.value as { name: string }[]).map((t) => t.name).join(", "),
      };
    case "type_edit":
    case "status_edit":
      return { type, value: raw.valueForDisplay ?? String(raw.value) };
    case "transfer_set_source":
    case "transfer_set_destination":
      return { type, value: String((raw.value as { id: number }).id) };
    default:
      return { type, value: String(raw.value) };
  }
}

export function mapApixRule(raw: ApixRule): BuxferRule {
  const filters: RuleFilter[] = [];
  const actions: RuleAction[] = [];
  const unmapped: { filters: unknown[]; actions: unknown[] } = {
    filters: [],
    actions: [],
  };
  for (const f of raw.data.filters) {
    const mapped = mapFilter(f);
    if (mapped) filters.push(mapped);
    else unmapped.filters.push(f);
  }
  for (const a of raw.data.actions) {
    const mapped = mapAction(a);
    if (mapped) actions.push(mapped);
    else unmapped.actions.push(a);
  }
  const rule: BuxferRule = { id: String(raw.id), filters, actions };
  if (unmapped.filters.length > 0 || unmapped.actions.length > 0) {
    rule.unmapped = unmapped;
  }
  return rule;
}

export async function fetchRules(
  session: WebSession,
  http: ApixHttp,
): Promise<BuxferRule[]> {
  const items = await fetchAllItems<ApixRule>(async (navStart) => {
    const res = await http.get<ApixPage<ApixRule>>(
      `${APIX_BASE_URL}/apix/rules?navStart=${navStart}`,
      {
        headers: {
          cookie: session.cookie,
          accept: "application/json",
          "user-agent": APIX_USER_AGENT,
        },
      },
    );
    return res.data;
  });
  return items.map((rule) => mapApixRule(rule));
}

export async function extractRules(): Promise<BuxferRule[]> {
  const email = process.env.BUXFER_EMAIL;
  const password = process.env.BUXFER_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "BUXFER_EMAIL and BUXFER_PASSWORD must be set in environment / .env file.",
    );
  }
  const http = axiosApixHttp();
  const session = await loginWebSession(email, password, http);
  return fetchRules(session, http);
}
