import { EtlConfig } from "../config";
import { GoaldyAccount } from "../goaldy/api";
import { SnapshotAccount } from "../snapshot";

export const ACCOUNT_TYPE_MAP: Record<string, string> = {
  Checking: "checking",
  Savings: "savings",
  "Credit card": "credit",
  Investment: "investment",
  Loan: "loan",
  House: "real_estate",
  Pension: "retirement",
};

/** Leading run of 4+ digits in a Buxfer account name, or null. */
export function extractAccountNumber(name: string): string | null {
  return /^(\d{4,})/.exec(name)?.[1] ?? null;
}

/** Split a moneyman description on the first " | " into description and notes. */
export function moneymanJoinSplit(description: string): {
  description: string;
  notes: string | null;
} {
  const i = description.indexOf(" | ");
  if (i < 0) return { description, notes: null };
  return {
    description: description.slice(0, i),
    notes: description.slice(i + 3),
  };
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
  | { kind: "refuse"; buxferId: string; reason: string };

const norm = (s: string) => s.trim().toLowerCase();

export function planAccounts(
  snapshot: SnapshotAccount[],
  goaldy: GoaldyAccount[],
  overrides: EtlConfig["accounts"],
): AccountAction[] {
  const numberCounts = new Map<string, number>();
  for (const a of snapshot) {
    if (overrides[String(a.id)] !== undefined) continue;
    const n = extractAccountNumber(a.name ?? "");
    if (n !== null) numberCounts.set(n, (numberCounts.get(n) ?? 0) + 1);
  }

  return snapshot.map((account): AccountAction => {
    const buxferId = String(account.id);
    const refuse = (reason: string): AccountAction => ({
      kind: "refuse",
      buxferId,
      reason,
    });
    const override = overrides[buxferId];
    if (override === "skip") return { kind: "skip", buxferId };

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
      (match = goaldy.find((g) => g.accountNumber === number))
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
    if (warning !== undefined) action.warning = warning;
    if (kind === "matched-by-name" && match.accountNumber === null && number) {
      action.patchNumber = number;
    }
    return action;
  });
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
