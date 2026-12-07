import * as fs from "fs";
import * as path from "path";
import stripJsonComments from "strip-json-comments";

export interface EtlConfig {
  goaldy: { baseUrl: string; tokenEnv: string };
  load: { tags: "keep" | "replace" };
  accounts: Record<string, { goaldyAccountId: string } | "skip">;
}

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

  let tags: "keep" | "replace" = "replace";
  if (raw.load !== undefined) {
    if (!isObject(raw.load)) return fail("load must be an object");
    if (raw.load.tags !== undefined) {
      if (raw.load.tags !== "keep" && raw.load.tags !== "replace") {
        return fail('load.tags must be "keep" or "replace"');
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
      } else {
        return fail(
          `accounts.${id} must be "skip" or { "goaldyAccountId": "<non-empty string>" }`,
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
