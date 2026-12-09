import {
  ACCOUNT_TYPE_MAP,
  AccountAction,
  absentAccounts,
  accountMapOf,
  extractAccountNumber,
  moneymanJoinSplit,
  normalizeAccountNumber,
  planAccounts,
} from "../../../etl/map/accounts";
import { readSnapshot, Snapshot, SnapshotAccount } from "../../../etl/snapshot";
import { GoaldyAccount } from "../../../etl/goaldy/api";

let accounts: SnapshotAccount[];
beforeAll(async () => {
  accounts = (await readSnapshot("src/test/fixtures/snapshot")).accounts;
});

const g = (o: Partial<GoaldyAccount> & { id: string }): GoaldyAccount => ({
  name: "x",
  type: "checking",
  currency: "ILS",
  accountNumber: null,
  isClosed: false,
  ...o,
});
const byId = (actions: AccountAction[], id: string) =>
  actions.find((a) => a.buxferId === id)!;
const withDetails = (id: string, d: object | null): SnapshotAccount[] =>
  accounts
    .filter((a) => String(a.id) === id)
    .map((a) => ({
      ...a,
      details: d === null ? null : { ...a.details!, ...d },
    }));

describe("planAccounts with numeric Buxfer ids", () => {
  it("yields string buxferIds and honours a string-keyed override", () => {
    const [a] = withDetails("1001", {});
    expect(typeof a.id).toBe("number");
    const actions = planAccounts([a], [g({ id: "G" })], {
      "1001": { goaldyAccountId: "G" },
    });
    expect(actions).toEqual([
      { kind: "matched-by-override", buxferId: "1001", goaldyId: "G" },
    ]);
  });
});

describe("extractAccountNumber", () => {
  it.each([
    ["4821-Alder Bank Everyday", "4821"],
    ["930112345-Cedar Card Gold", "930112345"],
    ["059641-Bank Joint", "59641"],
    ["057310-Birch", "57310"],
    ["1564-Nisan", "1564"],
    ["Name Surname xxxx2501", "2501"],
    ["Card ****2501 gold", "2501"],
    ["Card \u2022\u2022\u20222501", "2501"],
    ["Card XX2501 gold", "2501"],
    ["920167772-Funds", "920167772"],
    ["0001234-X", "1234"],
    ["007-Bond", null],
    ["123-short", null],
    ["Maple Street flat", null],
    ["Bank 4821", "4821"],
  ])("%s -> %s", (name, expected) => {
    expect(extractAccountNumber(name)).toBe(expected);
  });
});

describe("normalizeAccountNumber", () => {
  it.each([
    ["059641", "59641"],
    ["xxxx2501", "2501"],
    ["0001234", "1234"],
    ["007", null],
    ["", null],
  ])("%s -> %s", (value, expected) => {
    expect(normalizeAccountNumber(value)).toBe(expected);
  });
});

describe("planAccounts with normalised numbers", () => {
  const acct = (id: number, name: string): SnapshotAccount => ({
    ...withDetails("1001", {})[0],
    id,
    name,
  });
  it.each(["59641", "059641"])(
    "059641-... matches a Goaldy number of %s by number",
    (stored) => {
      const [a] = planAccounts(
        [acct(1, "059641-Bank Joint")],
        [g({ id: "G", name: "other", accountNumber: stored })],
        {},
      );
      expect(a).toMatchObject({ kind: "matched-by-number", goaldyId: "G" });
    },
  );
  it("a masked name matches Goaldy 2501", () => {
    const [a] = planAccounts(
      [acct(1, "Name Surname xxxx2501")],
      [g({ id: "G", name: "other", accountNumber: "2501" })],
      {},
    );
    expect(a).toMatchObject({ kind: "matched-by-number", goaldyId: "G" });
  });
  it("a created account carries the normalised number", () => {
    const [a] = planAccounts([acct(1, "059641-Bank Joint")], [], {});
    expect(a.kind === "create" && a.account.accountNumber).toBe("59641");
  });
  it("a name match patches the normalised number when Goaldy has none", () => {
    const [a] = planAccounts(
      [acct(1, "059641-Bank Joint")],
      [g({ id: "G", name: "059641-bank joint" })],
      {},
    );
    expect(a).toMatchObject({ kind: "matched-by-name", patchNumber: "59641" });
  });
  it("a name match with an equal-after-normalising Goaldy number matches by number and repairs it", () => {
    const [a] = planAccounts(
      [acct(1, "059641-Bank Joint")],
      [g({ id: "G", name: "059641-bank joint", accountNumber: "059641" })],
      {},
    );
    // matched by number first; the differing stored form is repaired
    expect(a).toMatchObject({
      kind: "matched-by-number",
      goaldyId: "G",
      patchNumber: "59641",
    });
  });
  it.each([
    ["058734-Bank", "058734", "58734"],
    ["Name xxxx2501", "xxxx2501", "2501"],
  ])(
    "%s matched by number repairs Goaldy's %s to %s",
    (name, stored, fixed) => {
      const [a] = planAccounts(
        [acct(1, name)],
        [g({ id: "G", name: "other", accountNumber: stored })],
        {},
      );
      expect(a).toMatchObject({
        kind: "matched-by-number",
        patchNumber: fixed,
      });
    },
  );
  it("a number match on an already-normalised Goaldy number does not patch", () => {
    const [a] = planAccounts(
      [acct(1, "058734-Bank")],
      [g({ id: "G", name: "other", accountNumber: "58734" })],
      {},
    );
    expect(a.kind).toBe("matched-by-number");
    expect("patchNumber" in a).toBe(false);
  });
  it("accounts sharing 59641 after normalising are shared", () => {
    const actions = planAccounts(
      [acct(1, "059641-One"), acct(2, "59641-Two")],
      [],
      {},
    );
    for (const a of actions) {
      expect(a.kind === "create" && a.account.accountNumber).toBeNull();
      expect(a.kind === "create" && a.warning).toContain(
        "duplicate account number 59641 ignored",
      );
    }
  });
});

describe("moneymanJoinSplit", () => {
  it.each([
    ["a | b", { description: "a", notes: "b" }],
    ["a | b | c", { description: "a", notes: "b | c" }],
    [" a  |  b ", { description: "a", notes: "b" }],
    ["Grocer | ", { description: "Grocer", notes: null }],
    [" | x", { description: "| x", notes: null }],
    ["plain", { description: "plain", notes: null }],
    ["a|b", { description: "a|b", notes: null }],
  ])("%s", (input, expected) => {
    expect(moneymanJoinSplit(input)).toEqual(expected);
  });
});

describe("planAccounts", () => {
  it("empty Goaldy yields 7 creates", () => {
    const actions = planAccounts(accounts, [], {});
    expect(actions).toHaveLength(7);
    expect(actions.every((a) => a.kind === "create")).toBe(true);
    const numbers = actions.map((a) =>
      a.kind === "create" ? a.account.accountNumber : "bad",
    );
    expect(numbers).toEqual([
      "4821",
      "57310",
      "930112345",
      "1177",
      "6604",
      null,
      null,
    ]);
    expect(byId(actions, "1001")).toEqual({
      kind: "create",
      buxferId: "1001",
      account: {
        name: "4821-Alder Bank Everyday",
        type: "checking",
        currency: "ILS",
        institution: "Alder Bank",
        accountNumber: "4821",
      },
      archived: false,
    });
    expect((byId(actions, "1004") as any).account.currency).toBe("USD");
    const archived = actions.filter((a) => a.kind === "create" && a.archived);
    expect(archived.map((a) => a.buxferId)).toEqual(["1005"]);
  });

  it("institution falls back to account.bank, then null", () => {
    const a = withDetails("1001", { bank: null });
    expect((planAccounts(a, [], {})[0] as any).account.institution).toBe(
      "Alder Bank",
    );
    a[0].bank = undefined as any;
    expect((planAccounts(a, [], {})[0] as any).account.institution).toBeNull();
  });

  it("matches by number", () => {
    const actions = planAccounts(
      accounts,
      [g({ id: "G1", name: "whatever", accountNumber: "4821" })],
      {},
    );
    expect(byId(actions, "1001")).toEqual({
      kind: "matched-by-number",
      buxferId: "1001",
      goaldyId: "G1",
    });
    expect(actions.filter((a) => a.kind === "create")).toHaveLength(6);
  });

  it("number match beats name match", () => {
    const actions = planAccounts(
      accounts,
      [
        g({ id: "N", name: "other", accountNumber: "4821" }),
        g({ id: "M", name: "4821-alder bank everyday" }),
      ],
      {},
    );
    expect(byId(actions, "1001")).toMatchObject({
      kind: "matched-by-number",
      goaldyId: "N",
    });
  });

  it("matches by name case-insensitively with trim, no patchNumber without digits", () => {
    const actions = planAccounts(
      accounts,
      [g({ id: "G2", name: "  maple street FLAT ", type: "real_estate" })],
      {},
    );
    const a = byId(actions, "1006");
    expect(a).toEqual({
      kind: "matched-by-name",
      buxferId: "1006",
      goaldyId: "G2",
    });
    expect("patchNumber" in a).toBe(false);
  });

  it("name match patches the number only when Goaldy has none", () => {
    const actions = planAccounts(
      accounts,
      [
        g({ id: "G3", name: "4821-ALDER BANK EVERYDAY" }),
        g({
          id: "G4",
          name: "057310-Birch Credit Rainy day",
          type: "savings",
          accountNumber: "999999",
        }),
      ],
      {},
    );
    expect(byId(actions, "1001")).toEqual({
      kind: "matched-by-name",
      buxferId: "1001",
      goaldyId: "G3",
      patchNumber: "4821",
    });
    const b = byId(actions, "1002");
    expect(b).toMatchObject({ kind: "matched-by-name", goaldyId: "G4" });
    expect("patchNumber" in b).toBe(false);
  });

  it("overrides: skip and goaldyAccountId", () => {
    const actions = planAccounts(
      accounts,
      [g({ id: "G5", name: "unrelated", type: "savings" })],
      { "1001": "skip", "1002": { goaldyAccountId: "G5" } },
    );
    expect(byId(actions, "1001")).toEqual({ kind: "skip", buxferId: "1001" });
    expect(byId(actions, "1002")).toEqual({
      kind: "matched-by-override",
      buxferId: "1002",
      goaldyId: "G5",
    } as any);
  });

  it("override takes precedence over a number match", () => {
    const actions = planAccounts(
      withDetails("1001", {}),
      [g({ id: "N", accountNumber: "4821" }), g({ id: "O", name: "mine" })],
      { "1001": { goaldyAccountId: "O" } },
    );
    expect(actions[0]).toMatchObject({
      kind: "matched-by-override",
      goaldyId: "O",
    });
  });

  it("override pointing at an unknown Goaldy id is refused", () => {
    const actions = planAccounts(withDetails("1001", {}), [], {
      "1001": { goaldyAccountId: "nope" },
    });
    expect(actions[0].kind).toBe("refuse");
  });

  describe("refusals", () => {
    it("null details", () => {
      expect(planAccounts(withDetails("1001", null), [], {})).toEqual([
        {
          kind: "refuse",
          buxferId: "1001",
          reason: "no account details from the internal API",
        },
      ]);
    });

    it("unmapped type", () => {
      expect(
        planAccounts(withDetails("1001", { typeName: "Crypto" }), [], {}),
      ).toEqual([
        { kind: "refuse", buxferId: "1001", reason: "unmapped type Crypto" },
      ]);
    });

    describe("a number shared by several accounts", () => {
      const shared = (): SnapshotAccount[] => [
        ...withDetails("1001", {}),
        { ...withDetails("1002", {})[0], name: "4821-Other" },
      ];
      const warn = (id: string) =>
        `duplicate account number 4821 ignored for ${id}`;

      it("creates both without a number and warns", () => {
        const actions = planAccounts(shared(), [], {});
        for (const id of ["1001", "1002"]) {
          const a = byId(actions, id);
          expect(a.kind).toBe("create");
          if (a.kind !== "create") throw new Error("unreachable");
          expect(a.account.accountNumber).toBeNull();
          expect(a.warning).toBe(warn(id));
        }
      });

      it("matches by name without patching the number, and warns", () => {
        const actions = planAccounts(
          shared(),
          [
            g({ id: "N", name: "other", accountNumber: "4821" }),
            g({ id: "M", name: "4821-alder bank everyday" }),
          ],
          {},
        );
        expect(byId(actions, "1001")).toEqual({
          kind: "matched-by-name",
          buxferId: "1001",
          goaldyId: "M",
          warning: warn("1001"),
        });
      });

      it("a third account with a unique number still matches by number", () => {
        const actions = planAccounts(
          [...shared(), ...withDetails("1004", {})],
          [
            g({
              id: "U",
              accountNumber: "1177",
              type: "investment",
              currency: "USD",
            }),
          ],
          {},
        );
        const a = byId(actions, "1004");
        expect(a.kind).toBe("matched-by-number");
        expect("warning" in a).toBe(false);
      });

      it("an overridden account sharing the prefix leaves the other unique", () => {
        const actions = planAccounts(shared(), [g({ id: "G" })], {
          "1002": { goaldyAccountId: "G" },
        });
        const a = byId(actions, "1001");
        expect(a.kind).toBe("create");
        if (a.kind !== "create") throw new Error("unreachable");
        expect(a.account.accountNumber).toBe("4821");
        expect("warning" in a).toBe(false);
      });
    });

    it("currency mismatch", () => {
      const actions = planAccounts(
        accounts,
        [g({ id: "G", accountNumber: "1177", type: "investment" })],
        {},
      );
      expect(byId(actions, "1004")).toEqual({
        kind: "refuse",
        buxferId: "1004",
        reason: "currency mismatch: Buxfer USD, Goaldy ILS",
      });
    });

    it("type mismatch", () => {
      const actions = planAccounts(
        accounts,
        [g({ id: "G", accountNumber: "4821", type: "savings" })],
        {},
      );
      expect(byId(actions, "1001")).toEqual({
        kind: "refuse",
        buxferId: "1001",
        reason:
          "type mismatch: Buxfer Checking maps to checking, Goaldy is savings",
      });
    });

    it("name match and override are also checked", () => {
      const byName = planAccounts(
        withDetails("1006", {}),
        [
          g({
            id: "G",
            name: "Maple Street flat",
            type: "real_estate",
            currency: "USD",
          }),
        ],
        {},
      );
      expect(byName[0]).toMatchObject({
        kind: "refuse",
        reason: "currency mismatch: Buxfer ILS, Goaldy USD",
      });
      const byOverride = planAccounts(
        withDetails("1006", {}),
        [g({ id: "G", type: "loan" })],
        { "1006": { goaldyAccountId: "G" } },
      );
      expect(byOverride[0]).toMatchObject({
        kind: "refuse",
        reason:
          "type mismatch: Buxfer House maps to real_estate, Goaldy is loan",
      });
    });

    it("a skip override beats a refusal", () => {
      const actions = planAccounts(withDetails("1001", null), [], {
        "1001": "skip",
      });
      expect(actions).toEqual([{ kind: "skip", buxferId: "1001" }]);
    });
  });
});

describe("ACCOUNT_TYPE_MAP", () => {
  it("covers the fixture's types", () => {
    for (const a of accounts) {
      expect(ACCOUNT_TYPE_MAP[a.details!.typeName]).toBeDefined();
    }
  });
});

describe("accountMapOf", () => {
  it("composes matched and created ids; skipped and refused are absent", () => {
    const actions: AccountAction[] = [
      { kind: "matched-by-number", buxferId: "1", goaldyId: "A" },
      { kind: "matched-by-name", buxferId: "2", goaldyId: "B" },
      { kind: "matched-by-override", buxferId: "3", goaldyId: "C" },
      {
        kind: "create",
        buxferId: "4",
        account: {
          name: "n",
          type: "checking",
          currency: "ILS",
          institution: null,
          accountNumber: null,
        },
        archived: false,
      },
      { kind: "skip", buxferId: "5" },
      { kind: "refuse", buxferId: "6", reason: "r" },
    ];
    const m = accountMapOf(actions, new Map([["4", "D"]]));
    expect([...m.entries()]).toEqual([
      ["1", "A"],
      ["2", "B"],
      ["3", "C"],
      ["4", "D"],
    ]);
  });
});

describe("absentAccounts", () => {
  const trx = (o: object) => ({ type: "expense", ...o });
  const snap = (transactions: object[], ids: number[] = [1001]): Snapshot =>
    ({
      accounts: ids.map((id) => ({ id, name: `a${id}` })),
      transactions,
    }) as unknown as Snapshot;

  it("counts legs of every shape, majority name, sorted by rows", () => {
    const s = snap([
      trx({ accountId: 1001, accountName: "known" }),
      trx({ accountId: 7, accountName: "Old Name" }),
      trx({ accountId: 7, accountName: "Old Name" }),
      trx({ accountId: 7, accountName: "Other" }),
      trx({ type: "transfer", fromAccount: { id: 8, name: "Gone" } }),
      trx({
        type: "transfer",
        fromAccount: { id: 1001, name: "known" },
        toAccount: { id: 8, name: "Gone" },
      }),
      trx({ accountId: 0, accountName: "Zero" }),
      trx({ accountId: 0 }),
    ]);
    expect(absentAccounts(s)).toEqual([
      { id: "7", name: "Old Name", rows: 3 },
      { id: "8", name: "Gone", rows: 2 },
      { id: "0", name: "Zero", rows: 2 },
    ]);
  });

  it("skips a non-transfer row without an account id", () => {
    expect(absentAccounts(snap([trx({ accountName: "orphan" })]))).toEqual([]);
  });

  it("gives a null name when no row names the account", () => {
    expect(absentAccounts(snap([trx({ accountId: 9 })]))).toEqual([
      { id: "9", name: null, rows: 1 },
    ]);
  });
});

describe("planAccounts for absent accounts", () => {
  const absent = [{ id: "7", name: "Old Name", rows: 3 }];
  const plan = (o: Parameters<typeof planAccounts>[2]) =>
    planAccounts([], [g({ id: "G", type: "loan" })], o, absent);

  it("reports an absent account with no override", () => {
    expect(plan({})).toEqual([
      { kind: "absent", buxferId: "7", name: "Old Name", rows: 3 },
    ]);
  });
  it("skips", () => {
    expect(plan({ "7": "skip" })).toEqual([{ kind: "skip", buxferId: "7" }]);
  });
  it("maps to an existing Goaldy account without type or currency checks", () => {
    expect(plan({ "7": { goaldyAccountId: "G" } })).toEqual([
      { kind: "matched-by-override", buxferId: "7", goaldyId: "G" },
    ]);
  });
  it("refuses an unknown Goaldy account", () => {
    expect(plan({ "7": { goaldyAccountId: "nope" } })).toEqual([
      { kind: "refuse", buxferId: "7", reason: "unknown Goaldy account nope" },
    ]);
  });
  it("creates with defaults: archived, Buxfer name, no institution or number", () => {
    expect(
      plan({ "7": { create: { type: "savings", currency: "EUR" } } }),
    ).toEqual([
      {
        kind: "create",
        buxferId: "7",
        account: {
          name: "Old Name",
          type: "savings",
          currency: "EUR",
          institution: null,
          accountNumber: null,
        },
        archived: true,
      },
    ]);
  });
  it("create honours name and archived, and falls back to Buxfer account <id>", () => {
    const [a] = planAccounts(
      [],
      [],
      {
        "7": {
          create: {
            name: "Mine",
            type: "checking",
            currency: "ILS",
            archived: false,
          },
        },
      },
      absent,
    );
    expect(a).toMatchObject({ account: { name: "Mine" }, archived: false });
    const [b] = planAccounts(
      [],
      [],
      { "9": { create: { type: "checking", currency: "ILS" } } },
      [{ id: "9", name: null, rows: 1 }],
    );
    expect(b).toMatchObject({ account: { name: "Buxfer account 9" } });
  });
  describe("create override against an existing Goaldy account", () => {
    const create = { type: "savings", currency: "EUR" };
    const planWith = (existing: GoaldyAccount[], c: object = create) =>
      planAccounts([], existing, { "7": { create: c as never } }, absent);

    it("matches an archived account by normalised name instead of creating", () => {
      const actions = planWith([
        g({
          id: "GA",
          name: "  old NAME ",
          type: "savings",
          currency: "EUR",
          isClosed: true,
        }),
      ]);
      expect(actions).toEqual([
        { kind: "matched-by-name", buxferId: "7", goaldyId: "GA" },
      ]);
    });
    it("matches on the configured name when one is given", () => {
      const actions = planWith(
        [g({ id: "GB", name: "Mine", type: "savings", currency: "EUR" })],
        { ...create, name: "mine" },
      );
      expect(actions).toEqual([
        { kind: "matched-by-name", buxferId: "7", goaldyId: "GB" },
      ]);
    });
    it("refuses a type mismatch", () => {
      expect(
        planWith([
          g({ id: "GA", name: "Old Name", type: "loan", currency: "EUR" }),
        ]),
      ).toEqual([
        {
          kind: "refuse",
          buxferId: "7",
          reason: "type mismatch: config says savings, Goaldy is loan",
        },
      ]);
    });
    it("refuses a currency mismatch", () => {
      expect(
        planWith([
          g({ id: "GA", name: "Old Name", type: "savings", currency: "ILS" }),
        ]),
      ).toEqual([
        {
          kind: "refuse",
          buxferId: "7",
          reason: "currency mismatch: config EUR, Goaldy ILS",
        },
      ]);
    });
    it("still creates archived when no name matches", () => {
      const [a] = planWith([g({ id: "GA", name: "Other" })]);
      expect(a).toMatchObject({ kind: "create", archived: true });
    });
  });
  it("accountMapOf ignores absent actions", () => {
    expect(accountMapOf(plan({}), new Map()).size).toBe(0);
  });
});

describe("postLoanInterest warning", () => {
  const plan = (flag: boolean | undefined) => {
    const [loan] = withDetails("1005", {});
    return planAccounts(
      [loan],
      [
        g({
          id: "L",
          name: loan.name!,
          type: "loan",
          currency: loan.currency!,
          postLoanInterest: flag,
        }),
      ],
      {},
    )[0];
  };

  it("warns on a matched loan that posts interest automatically", () => {
    expect(plan(true)).toMatchObject({
      kind: "matched-by-name",
      goaldyId: "L",
      warning:
        "Goaldy account L posts loan interest automatically — historical valuations will post interest; turn it off before loading",
    });
  });

  it("does not warn when the flag is off or undefined", () => {
    expect("warning" in plan(false)).toBe(false);
    expect("warning" in plan(undefined)).toBe(false);
  });
});
