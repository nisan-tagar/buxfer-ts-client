import { EtlConfig } from "../config";
import { GoaldyAccount } from "../goaldy/api";
import { Snapshot, SnapshotAccount } from "../snapshot";

export const ACCOUNT_TYPE_MAP: Record<string, string> = {
  Checking: "checking",
  Savings: "savings",
  "Credit card": "credit",
  Investment: "investment",
  Loan: "loan",
  House: "real_estate",
  Pension: "retirement",
};

/**
 * moneyman's form of an account number: mask characters (x X * •) removed,
 * digits only, leading zeros stripped; null when under 4 digits remain.
 */
export function normalizeAccountNumber(value: string): string | null {
  const digits = value.replace(/\D/g, "").replace(/^0+/, "");
  return digits.length >= 4 ? digits : null;
}

/**
 * The account number in a Buxfer account name, normalised: the leading run of
 * 4+ digits, else a masked token anywhere (mask characters then digits) or a
 * trailing run of 4+ digits. Null when there is none or it has under 4 digits.
 */
export function extractAccountNumber(name: string): string | null {
  const token =
    /^\d{4,}/.exec(name)?.[0] ??
    /[xX*\u2022]+\d+/.exec(name)?.[0] ??
    /\d{4,}$/.exec(name)?.[0];
  return token === undefined ? null : normalizeAccountNumber(token);
}

/**
 * Split a moneyman-joined description on the first " | " (space-pipe-space)
 * into description and notes, trimming both sides. No separator: unchanged.
 */
export function moneymanJoinSplit(description: string): {
  description: string;
  notes: string | null;
} {
  const i = description.indexOf(" | ");
  if (i < 0) return { description, notes: null };
  const head = description.slice(0, i).trim();
  const tail = description.slice(i + 3).trim();
  // A stray separator must not make an empty description (a natural-key field).
  if (head === "") return { description: description.trim(), notes: null };
  return { description: head, notes: tail === "" ? null : tail };
}

export type AccountAction =
  | {
      kind: "matched-by-number" | "matched-by-name" | "matched-by-override";
      buxferId: string;
      goaldyId: string;
      patchNumber?: string;
      warning?: string;
    }
  | {
      kind: "create";
      buxferId: string;
      account: {
        name: string;
        type: string;
        currency: string;
        institution: string | null;
        accountNumber: string | null;
      };
      archived: boolean;
      warning?: string;
    }
  | { kind: "skip"; buxferId: string }
  | { kind: "absent"; buxferId: string; name: string | null; rows: number }
  | { kind: "refuse"; buxferId: string; reason: string };

export interface AbsentAccount {
  id: string;
  name: string | null;
  rows: number;
}

/**
 * Account ids that transaction legs reference but `snapshot.accounts` lacks
 * (closed or deleted in Buxfer): most frequent name seen and leg count,
 * busiest first.
 */
export function absentAccounts(snapshot: Snapshot): AbsentAccount[] {
  const known = new Set(snapshot.accounts.map((a) => String(a.id)));
  const seen = new Map<string, { rows: number; names: Map<string, number> }>();
  const note = (id: unknown, name: unknown) => {
    const key = String(id);
    if (known.has(key)) return;
    const e = seen.get(key) ?? { rows: 0, names: new Map() };
    e.rows++;
    if (typeof name === "string" && name !== "") {
      e.names.set(name, (e.names.get(name) ?? 0) + 1);
    }
    seen.set(key, e);
  };
  for (const t of snapshot.transactions ?? []) {
    if (t.type === "transfer") {
      if (t.fromAccount) note(t.fromAccount.id, t.fromAccount.name);
      if (t.toAccount) note(t.toAccount.id, t.toAccount.name);
    } else {
      if (t.accountId !== undefined && t.accountId !== null) {
        note(t.accountId, t.accountName);
      }
    }
  }
  return [...seen.entries()]
    .map(([id, e]) => ({
      id,
      name: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      rows: e.rows,
    }))
    .sort((a, b) => b.rows - a.rows);
}

const norm = (s: string) => s.trim().toLowerCase();

export function planAccounts(
  snapshot: SnapshotAccount[],
  goaldy: GoaldyAccount[],
  overrides: EtlConfig["accounts"],
  absent: AbsentAccount[] = [],
): AccountAction[] {
  const numberCounts = new Map<string, number>();
  for (const a of snapshot) {
    if (overrides[String(a.id)] !== undefined) continue;
    const n = extractAccountNumber(a.name ?? "");
    if (n !== null) numberCounts.set(n, (numberCounts.get(n) ?? 0) + 1);
  }

  const planAbsent = (a: AbsentAccount): AccountAction => {
    const buxferId = a.id;
    const override = overrides[buxferId];
    if (override === undefined) {
      return { kind: "absent", buxferId, name: a.name, rows: a.rows };
    }
    if (override === "skip") return { kind: "skip", buxferId };
    if ("goaldyAccountId" in override) {
      if (!goaldy.some((g) => g.id === override.goaldyAccountId)) {
        return {
          kind: "refuse",
          buxferId,
          reason: `unknown Goaldy account ${override.goaldyAccountId}`,
        };
      }
      return {
        kind: "matched-by-override",
        buxferId,
        goaldyId: override.goaldyAccountId,
      };
    }
    const c = override.create;
    const name = c.name ?? a.name ?? `Buxfer account ${buxferId}`;
    // Idempotency: a previous run may already have created it (archived
    // accounts are listed too), so match by name before creating.
    const match = goaldy.find((g) => norm(g.name) === norm(name));
    if (match !== undefined) {
      if (match.type !== c.type) {
        return {
          kind: "refuse",
          buxferId,
          reason: `type mismatch: config says ${c.type}, Goaldy is ${match.type}`,
        };
      }
      if (match.currency !== c.currency) {
        return {
          kind: "refuse",
          buxferId,
          reason: `currency mismatch: config ${c.currency}, Goaldy ${match.currency}`,
        };
      }
      return { kind: "matched-by-name", buxferId, goaldyId: match.id };
    }
    return {
      kind: "create",
      buxferId,
      account: {
        name,
        type: c.type,
        currency: c.currency,
        institution: null,
        accountNumber: null,
      },
      archived: c.archived ?? true,
    };
  };

  const actions = snapshot.map((account): AccountAction => {
    const buxferId = String(account.id);
    const refuse = (reason: string): AccountAction => ({
      kind: "refuse",
      buxferId,
      reason,
    });
    const override = overrides[buxferId];
    if (override === "skip") return { kind: "skip", buxferId };
    if (override !== undefined && "create" in override) {
      return refuse("create override is only for accounts absent from Buxfer");
    }

    const { details } = account;
    if (details === null) {
      return refuse("no account details from the internal API");
    }
    const mappedType = ACCOUNT_TYPE_MAP[details.typeName];
    if (mappedType === undefined) {
      return refuse(`unmapped type ${details.typeName}`);
    }
    const name = account.name ?? "";
    const currency = account.currency ?? details.currency;
    if (currency === null || currency === undefined) {
      return refuse("no currency on the Buxfer account");
    }
    let number = extractAccountNumber(name);
    let warning: string | undefined;
    if (override === undefined && number !== null) {
      if ((numberCounts.get(number) ?? 0) > 1) {
        // Shared by several accounts: a bank prefix, not an identifier.
        warning = `duplicate account number ${number} ignored for ${buxferId}`;
        number = null;
      }
    }

    let match: GoaldyAccount | undefined;
    let kind: "matched-by-number" | "matched-by-name" | "matched-by-override";
    if (override !== undefined) {
      kind = "matched-by-override";
      match = goaldy.find((g) => g.id === override.goaldyAccountId);
      if (match === undefined) {
        return refuse(`unknown Goaldy account ${override.goaldyAccountId}`);
      }
    } else if (
      number !== null &&
      (match = goaldy.find(
        (g) =>
          g.accountNumber !== null &&
          normalizeAccountNumber(g.accountNumber) === number,
      ))
    ) {
      kind = "matched-by-number";
    } else if ((match = goaldy.find((g) => norm(g.name) === norm(name)))) {
      kind = "matched-by-name";
    } else {
      return {
        kind: "create",
        buxferId,
        account: {
          name,
          type: mappedType,
          currency,
          institution: details.bank?.name ?? account.bank ?? null,
          accountNumber: number,
        },
        archived: details.status !== "active",
        ...(warning !== undefined && { warning }),
      };
    }

    if (match.currency !== currency) {
      return refuse(
        `currency mismatch: Buxfer ${currency}, Goaldy ${match.currency}`,
      );
    }
    if (match.type !== mappedType) {
      return refuse(
        `type mismatch: Buxfer ${details.typeName} maps to ${mappedType}, Goaldy is ${match.type}`,
      );
    }
    const action: AccountAction = { kind, buxferId, goaldyId: match.id };
    if (match.postLoanInterest === true) {
      const interest = `Goaldy account ${match.id} posts loan interest automatically — historical valuations will post interest; turn it off before loading`;
      warning = warning === undefined ? interest : `${warning}; ${interest}`;
    }
    if (warning !== undefined) action.warning = warning;
    // Only a Goaldy account without a number is patched; one holding the same
    // number (normalised) would have matched by number, a different one stays.
    if (kind === "matched-by-name" && number && match.accountNumber === null) {
      action.patchNumber = number;
    }
    // Goaldy's moneyman route compares account_number exactly, so a stored
    // form that differs only by normalisation (leading zero, mask) is rewritten.
    if (
      kind === "matched-by-number" &&
      number &&
      match.accountNumber !== number
    ) {
      action.patchNumber = number;
    }
    return action;
  });
  return [...actions, ...absent.map(planAbsent)];
}

/** buxferId → goaldyId once creates have executed (`created`: buxferId → new id). */
export function accountMapOf(
  actions: AccountAction[],
  created: Map<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of actions) {
    if (
      a.kind === "matched-by-number" ||
      a.kind === "matched-by-name" ||
      a.kind === "matched-by-override"
    ) {
      map.set(a.buxferId, a.goaldyId);
    } else if (a.kind === "create") {
      const id = created.get(a.buxferId);
      if (id !== undefined) map.set(a.buxferId, id);
    }
  }
  return map;
}
