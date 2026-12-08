import { isValid, parse } from "date-fns";

export type EtlStep = "transactions" | "balances" | "budgets";
export type TagsMode = "keep" | "replace" | "none";

export type EtlArgs =
  | { command: "extract"; from?: string; out: string }
  | {
      command: "load";
      snapshot: string;
      tags?: TagsMode;
      dryRun: boolean;
      reset: boolean;
      skip: Set<EtlStep>;
      out: string;
    }
  | {
      command: "run";
      from?: string;
      out: string;
      tags?: TagsMode;
      dryRun: boolean;
      reset: boolean;
      skip: Set<EtlStep>;
    };

export type ExtractArgs = Extract<EtlArgs, { command: "extract" }>;

export const USAGE = [
  "Usage:",
  "  etl extract [--from YYYY-MM-DD] [--out <dir>]",
  "  etl load --snapshot <dir|latest> [--out <dir>] [--tags keep|replace|none] [--dry-run] [--reset] [--skip transactions|balances|budgets]...",
  "  etl run [--from YYYY-MM-DD] [--out <dir>] [--tags keep|replace|none] [--dry-run] [--reset] [--skip transactions|balances|budgets]...",
].join("\n");

export class UsageError extends Error {}

function isRealDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    isValid(parse(value, "yyyy-MM-dd", new Date()))
  );
}

const VALUE_FLAGS = new Set([
  "--from",
  "--out",
  "--snapshot",
  "--tags",
  "--skip",
]);
const BOOL_FLAGS = new Set(["--dry-run", "--reset"]);
const STEPS: EtlStep[] = ["transactions", "balances", "budgets"];
const ALLOWED: Record<string, string[]> = {
  extract: ["--from", "--out"],
  load: ["--snapshot", "--out", "--tags", "--dry-run", "--reset", "--skip"],
  run: ["--from", "--out", "--tags", "--dry-run", "--reset", "--skip"],
};

export function parseArgs(argv: string[]): EtlArgs {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};
  const bools = new Set<string>();
  const skipValues: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    if (BOOL_FLAGS.has(arg)) {
      bools.add(arg);
      continue;
    }
    if (!VALUE_FLAGS.has(arg)) {
      throw new UsageError(`Unknown option: ${arg}`);
    }
    const value = argv[++i];
    if (value === undefined) {
      throw new UsageError(`Option ${arg} needs a value`);
    }
    if (arg === "--skip") skipValues.push(value);
    else flags[arg] = value;
  }

  const [command] = positionals;
  if (command === undefined) throw new UsageError(USAGE);
  if (command !== "extract" && command !== "load" && command !== "run") {
    throw new UsageError(`Unknown command: ${command}`);
  }

  const used = [
    ...Object.keys(flags),
    ...bools,
    ...(skipValues.length ? ["--skip"] : []),
  ];
  for (const f of used) {
    if (!ALLOWED[command].includes(f)) {
      throw new UsageError(`Option ${f} is not valid for ${command}`);
    }
  }

  const from = flags["--from"];
  if (from !== undefined && !isRealDate(from)) {
    throw new UsageError(
      `--from must be a real date in YYYY-MM-DD form, got ${from}`,
    );
  }
  const out = flags["--out"] ?? "snapshots";

  if (command === "extract") {
    return { command, ...(from !== undefined && { from }), out };
  }

  const rawTags = flags["--tags"];
  if (
    rawTags !== undefined &&
    rawTags !== "keep" &&
    rawTags !== "replace" &&
    rawTags !== "none"
  ) {
    throw new UsageError(
      `--tags must be keep, replace or none, got ${rawTags}`,
    );
  }
  const tags: TagsMode | undefined = rawTags;
  const skip = new Set<EtlStep>();
  for (const v of skipValues) {
    if (!STEPS.includes(v as EtlStep)) {
      throw new UsageError(
        `--skip must be one of ${STEPS.join("|")}, got ${v}`,
      );
    }
    skip.add(v as EtlStep);
  }
  const common = {
    ...(tags !== undefined && { tags }),
    dryRun: bools.has("--dry-run"),
    reset: bools.has("--reset"),
    skip,
    out,
  };

  if (command === "run") {
    return { command, ...(from !== undefined && { from }), ...common };
  }
  const snapshot = flags["--snapshot"];
  if (snapshot === undefined) {
    throw new UsageError("--snapshot is required for load");
  }
  return { command, snapshot, ...common };
}
