import * as fs from "fs";
import * as path from "path";
import stripJsonComments from "strip-json-comments";
import { ACCOUNT_TYPE_MAP } from "./map/accounts";

export interface EtlConfig {
  goaldy: { baseUrl: string; tokenEnv: string };
  load: { tags: "keep" | "replace" | "none" };
  accounts: Record<string, AccountOverride>;
}

export type GoaldyAccountType =
  | "checking"
  | "savings"
  | "credit"
  | "investment"
  | "retirement"
  | "real_estate"
  | "loan";

export type AccountOverride =
  | { goaldyAccountId: string }
  | "skip"
  | {
      create: {
        name?: string;
        type: GoaldyAccountType;
        currency: string;
        archived?: boolean;
      };
    };

const GOALDY_TYPES = new Set<string>(Object.values(ACCOUNT_TYPE_MAP));

export class ConfigError extends Error {}

const fail = (msg: string): never => {
  throw new ConfigError(`config.etl.jsonc: ${msg}`);
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isNonEmptyString = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

export function loadEtlConfig(
  filePath: string = path.resolve(process.cwd(), "config.etl.jsonc"),
): EtlConfig {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    throw new ConfigError(`config.etl.jsonc: cannot read ${filePath}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonComments(text));
  } catch (e) {
    throw new ConfigError(
      `config.etl.jsonc: ${filePath} is not valid JSONC (${(e as Error).message})`,
    );
  }
  if (!isObject(raw)) return fail("root must be an object");

  const goaldy = raw.goaldy;
  if (goaldy === undefined) return fail("goaldy.baseUrl is required");
  if (!isObject(goaldy)) return fail("goaldy must be an object");
  if (!isNonEmptyString(goaldy.baseUrl)) {
    return fail("goaldy.baseUrl is required (a non-empty string)");
  }
  try {
    new URL(goaldy.baseUrl);
  } catch {
    return fail("goaldy.baseUrl must be a valid URL");
  }
  if (!isNonEmptyString(goaldy.tokenEnv)) {
    return fail("goaldy.tokenEnv is required (a non-empty string)");
  }

  let tags: "keep" | "replace" | "none" = "replace";
  if (raw.load !== undefined) {
    if (!isObject(raw.load)) return fail("load must be an object");
    if (raw.load.tags !== undefined) {
      if (
        raw.load.tags !== "keep" &&
        raw.load.tags !== "replace" &&
        raw.load.tags !== "none"
      ) {
        return fail('load.tags must be "keep", "replace" or "none"');
      }
      tags = raw.load.tags;
    }
  }

  const accounts: EtlConfig["accounts"] = {};
  if (raw.accounts !== undefined) {
    if (!isObject(raw.accounts)) return fail("accounts must be an object");
    for (const [id, v] of Object.entries(raw.accounts)) {
      if (v === "skip") accounts[id] = "skip";
      else if (isObject(v) && isNonEmptyString(v.goaldyAccountId)) {
        accounts[id] = { goaldyAccountId: v.goaldyAccountId };
      } else if (isObject(v) && isObject(v.create)) {
        const c = v.create;
        if (typeof c.type !== "string" || !GOALDY_TYPES.has(c.type)) {
          return fail(
            `accounts.${id}.create.type must be one of ${[...GOALDY_TYPES].join(", ")}`,
          );
        }
        if (!isNonEmptyString(c.currency)) {
          return fail(
            `accounts.${id}.create.currency must be a non-empty string`,
          );
        }
        if (c.name !== undefined && !isNonEmptyString(c.name)) {
          return fail(`accounts.${id}.create.name must be a non-empty string`);
        }
        if (c.archived !== undefined && typeof c.archived !== "boolean") {
          return fail(`accounts.${id}.create.archived must be a boolean`);
        }
        accounts[id] = {
          create: {
            ...(c.name !== undefined && { name: c.name as string }),
            type: c.type as GoaldyAccountType,
            currency: c.currency,
            ...(c.archived !== undefined && { archived: c.archived }),
          },
        };
      } else {
        return fail(
          `accounts.${id} must be "skip", { "goaldyAccountId": "<non-empty string>" } or { "create": { "type", "currency" } }`,
        );
      }
    }
  }

  return {
    goaldy: { baseUrl: goaldy.baseUrl, tokenEnv: goaldy.tokenEnv },
    load: { tags },
    accounts,
  };
}
