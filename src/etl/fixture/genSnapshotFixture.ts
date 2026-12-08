import * as fs from "fs";
import * as path from "path";
import { BuxferRule, BuxferTransaction } from "../../interface";
import { BuxferAccountDetails } from "../../apix/accounts";
import {
  FILE_KEYS,
  Snapshot,
  SnapshotAccount,
  SnapshotBudget,
  SnapshotTag,
} from "../snapshot";

// Fully synthetic data: a pure function of the seed, no real names or figures.

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Row = Omit<BuxferTransaction, "accountId" | "id" | "status"> &
  Partial<Pick<BuxferTransaction, "accountId" | "status">>;

const ACCOUNT_ROWS = [
  { type: 0, typeName: "Checking", name: "4821-Alder Bank Everyday" },
  { type: 1, typeName: "Savings", name: "057310-Birch Credit Rainy day" },
  { type: 2, typeName: "Credit card", name: "930112345-Cedar Card Gold" },
  { type: 4, typeName: "Investment", name: "1177-Elm Brokers Global" },
  { type: 5, typeName: "Loan", name: "6604-Fir Lending Car loan" },
  { type: 8, typeName: "House", name: "Maple Street flat" },
  { type: 21, typeName: "Pension", name: "Retirement pot" },
];
const BANKS = ["Alder Bank", "Birch Credit", "Cedar Card", "Elm Brokers"];

const WORDS = [
  "orchid",
  "lantern",
  "pebble",
  "saffron",
  "harbor",
  "quartz",
  "meadow",
  "tangerine",
  "copper",
  "willow",
  "ember",
  "juniper",
];
const SUFFIXES = ["market", "cafe", "kiosk", "studio", "depot", "club"];

function dateFromDay(day: number): string {
  return new Date(Date.UTC(2024, 0, 1) + day * 86400000)
    .toISOString()
    .slice(0, 10);
}

export function generateFixtureSnapshot(seed = 20261206): Snapshot {
  const rand = mulberry32(seed);
  const int = (min: number, max: number) =>
    min + Math.floor(rand() * (max - min + 1));
  const pick = <T>(arr: T[]): T => arr[int(0, arr.length - 1)];
  const amount = () => int(100, 500000) / 100;

  // Accounts. Buxfer ids are numbers in both the public API and apix.
  const accounts: SnapshotAccount[] = ACCOUNT_ROWS.map((a, i) => {
    const isInvestment = a.type === 4;
    const details: BuxferAccountDetails = {
      id: 1001 + i,
      type: a.type,
      typeName: a.typeName,
      sectionName: isInvestment ? "INVESTMENT" : a.typeName,
      status: a.type === 5 ? "closed" : "active",
      currency: isInvestment ? "USD" : null,
      bank: { id: 11 + i, name: BANKS[i % BANKS.length] },
    };
    const negative = a.type === 2 || a.type === 5;
    return {
      id: 1001 + i,
      name: a.name,
      bank: details.bank!.name,
      balance: (negative ? -1 : 1) * amount(),
      lastSynced: `2026-12-0${int(1, 5)} 0${int(1, 9)}:${int(10, 59)}:00`,
      currency: isInvestment ? "USD" : "ILS",
      totalCreditLine: a.type === 2 ? 20000 : 0,
      details,
    };
  });
  const [checking, savings, card, invest, loan, house, pension] = accounts;
  const acc = (a: SnapshotAccount) => ({ id: a.id as number, name: a.name! });

  // Tags: three levels, two leaves named "Fees" under different parents.
  const tagDefs: [number, string, number][] = [
    [2001, "Living", -1],
    [2002, "Food", 2001],
    [2003, "Groceries", 2002],
    [2004, "Dining", 2002],
    [2005, "Bills", 2001],
    [2006, "Fees", 2005],
    [2007, "Utilities", 2005],
    [2008, "Finance", -1],
    [2009, "Banking", 2008],
    [2010, "Fees", 2009],
    [2011, "Interest", 2009],
    [2012, "Leisure", -1],
    [2013, "Travel", 2012],
    [2014, "Flights", 2013],
    [2015, "added-by-moneyman-etl", -1],
  ];
  const byTagId = new Map(tagDefs.map((d) => [d[0], d]));
  const fullName = (id: number): string => {
    const [, name, parentId] = byTagId.get(id)!;
    return parentId === -1 ? name : `${fullName(parentId)} / ${name}`;
  };
  // Real shape: `name` is the full path, `relativeName` the leaf label.
  const tags: SnapshotTag[] = tagDefs.map(([id, name, parentId]) => ({
    id,
    name: fullName(id),
    parentId,
    relativeName: name,
  }));
  const leaves = [
    "Living / Food / Groceries",
    "Living / Food / Dining",
    "Living / Bills / Utilities",
    "Finance / Banking / Interest",
    "Leisure / Travel / Flights",
  ];

  // Transactions.
  const rows: Row[] = [];
  const add = (r: Row) => rows.push(r);
  const tagged = (names: string[]) =>
    names.length
      ? { tags: names.join(", "), tagNames: names }
      : { tags: "", tagNames: [] as string[] };
  const base = (
    a: SnapshotAccount,
    type: Row["type"],
    description: string,
    day: number,
    amt: number,
    tagNames: string[] = [],
  ): Row => ({
    description,
    amount: amt,
    accountId: a.id as number,
    accountName: a.name,
    date: dateFromDay(day),
    type,
    isPending: false,
    isFutureDated: false,
    ...tagged(tagNames),
  });

  // Opening balances and adjustments: one-sided transfers, positive amount;
  // toAccount = increase, fromAccount = decrease.
  const adjust = (
    a: SnapshotAccount,
    desc: string,
    day: number,
    increase: boolean,
  ): Row => ({
    description: desc,
    amount: amount(),
    date: dateFromDay(day),
    type: "transfer",
    isPending: false,
    isFutureDated: false,
    ...(increase ? { toAccount: acc(a) } : { fromAccount: acc(a) }),
    ...tagged([]),
  });
  for (const [a, d] of [
    [checking, 0],
    [pension, 1],
    [loan, 2],
  ] as const) {
    add(adjust(a, "Opening balance", d, true));
    add(adjust(a, "Balance adjustment", 300 + d * 7, d !== 1));
  }
  add(adjust(house, "Equity Appraisal", 400, true));

  // One of each GET type.
  add({
    ...base(checking, "expense", "orchid market", 40, amount(), [
      "Living / Food / Groceries",
    ]),
    status: "reconciled",
  });
  add(base(checking, "income", "lantern studio payout", 41, amount()));
  add(base(invest, "investment purchase", "quartz fund units", 120, amount()));
  add(base(invest, "investment sale", "quartz fund units", 240, amount()));
  add(base(invest, "dividend", "quartz fund payout", 260, amount()));
  add(
    base(card, "refund", "pebble depot return", 150, amount(), [
      "Living / Food / Dining",
    ]),
  );
  add(base(card, "sharedBill", "harbor cafe group dinner", 151, amount()));

  // Transfers: two-sided, one-sided mirror pair, cross-currency.
  const transfer = (
    d: number,
    amt: number,
    desc: string,
    from?: SnapshotAccount,
    to?: SnapshotAccount,
  ): Row => ({
    description: desc,
    amount: amt,
    date: dateFromDay(d),
    type: "transfer",
    isPending: false,
    isFutureDated: false,
    ...(from ? { fromAccount: acc(from) } : {}),
    ...(to ? { toAccount: acc(to) } : {}),
    ...tagged([]),
  });
  add(transfer(60, amount(), "saving up", checking, savings));
  const mirrored = amount();
  add(transfer(80, mirrored, "card settlement", checking, undefined));
  add(transfer(83, mirrored, "card settlement", undefined, card));
  add(transfer(100, amount(), "fund top-up", checking, invest));

  // Special rows.
  add(
    base(card, "expense", "meadow kiosk", 200, amount(), [
      "Living / Bills / Fees",
      "Living / Bills / Fees",
    ]),
  );
  add({
    ...base(checking, "expense", "willow club", 210, amount()),
    status: "pending",
    isPending: true,
  });
  add({
    ...base(checking, "expense", "ember depot", 0, amount()),
    date: "2027-01-15",
    isFutureDated: true,
  });
  add(base(checking, "expense", "free sample kiosk", 220, 0));
  add(
    base(
      checking,
      "expense",
      "juniper studio | tangerine club",
      230,
      amount(),
      ["added-by-moneyman-etl"],
    ),
  );

  // A moneyman-joined row Buxfer rules retagged: real tag, no marker.
  add(
    base(card, "expense", "grocer corner | receipt 123", 235, amount(), [
      "Living / Food / Dining",
    ]),
  );

  // Fill to about 60 with PRNG rows.
  const spenders = [checking, card, savings];
  while (rows.length < 60) {
    const a = pick(spenders);
    const income = rand() < 0.15;
    const t = rand() < 0.5 ? [pick(leaves)] : [];
    add(
      base(
        a,
        income ? "income" : "expense",
        `${pick(WORDS)} ${pick(SUFFIXES)}`,
        int(0, 1060),
        amount(),
        t,
      ),
    );
  }

  // Pension yield: a plain row in a valued account (a valuation observation).
  // Fixed amount and a date after every other row, so no id or PRNG draw moves.
  add(base(pension, "income", "meadow fund yield", 1030, 123.45));

  const transactions = rows
    .map((r, i) => ({ r, i }))
    .sort((x, y) =>
      x.r.date < y.r.date ? -1 : x.r.date > y.r.date ? 1 : x.i - y.i,
    )
    .map(({ r }, n) => ({
      id: 5001 + n,
      status: "cleared",
      ...r,
    })) as BuxferTransaction[];

  const rules: BuxferRule[] = [
    {
      id: "1",
      filters: [
        {
          field: "description",
          operator: "contains_phrase",
          value: "orchid market",
        },
      ],
      actions: [{ type: "add_tags", value: "Groceries" }],
    },
    {
      id: "2",
      filters: [{ field: "amount", operator: "gt", value: "1000" }],
      actions: [
        { type: "set_type", value: "transfer" },
        { type: "set_status", value: "cleared" },
      ],
    },
    {
      id: "3",
      filters: [
        { field: "account", operator: "equals", value: checking.name! },
      ],
      actions: [
        { type: "set_transfer_destination_account", value: savings.name! },
      ],
    },
    {
      id: "4",
      filters: [],
      actions: [],
      unmapped: {
        filters: [{ filter: "memo", matchType: "contains_text", value: "x" }],
        actions: [{ action: "attachment_add", value: 1 }],
      },
    },
  ];

  // Real budget shape: one tag per budget, numeric period size and unit.
  const budget = (
    id: number,
    tagId: number,
    limit: number,
    periodSize: number,
    type: 1 | 2,
  ): SnapshotBudget => ({
    id,
    budgetId: id,
    name: fullName(tagId),
    tagId,
    tag: {
      id: tagId,
      name: fullName(tagId),
      relativeName: byTagId.get(tagId)![1],
      parentId: byTagId.get(tagId)![2],
    },
    limit,
    spent: Math.round(limit / 3),
    balance: limit - Math.round(limit / 3),
    periodSize,
    periodUnit: "month",
    period: "Dec",
    startDate: "2026-01-01",
    stopDate: null,
    type,
    editMode: 0,
    isRolledOver: 0,
    eventId: null,
  });
  const budgets: SnapshotBudget[] = [
    budget(3001, 2003, 1500, 1, 1), // leaf, monthly: set
    budget(3002, 2002, 2500, 1, 1), // parent tag: not a leaf
    budget(3003, 2007, 400, 2, 1), // two-month period: unsupported
    budget(3004, 2014, 900, 1, 2), // type 2 (income), leaf tag: set
  ];

  return {
    manifest: {
      pulledAt: "2026-12-06T10:15:30.000Z",
      range: null,
      counts: {
        accounts: accounts.length,
        tags: tags.length,
        transactions: transactions.length,
        rules: rules.length,
        budgets: budgets.length,
      },
      libraryVersion: "1.3.0",
      defaultCurrency: "ILS",
    },
    accounts,
    tags,
    transactions,
    rules,
    budgets,
  };
}

export async function writeFixtureFiles(
  dir: string,
  snapshot: Snapshot,
): Promise<void> {
  await fs.promises.mkdir(dir, { recursive: true });
  for (const key of FILE_KEYS) {
    await fs.promises.writeFile(
      path.join(dir, `${key}.json`),
      JSON.stringify(snapshot[key], null, 2) + "\n",
    );
  }
}
