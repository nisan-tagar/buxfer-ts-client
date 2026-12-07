import { isValid, parse } from "date-fns";

export interface ExtractArgs {
  command: "extract";
  from?: string;
  out: string;
}

export const USAGE = "Usage: etl extract [--from YYYY-MM-DD] [--out <dir>]";

export class UsageError extends Error {}

function isRealDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    isValid(parse(value, "yyyy-MM-dd", new Date()))
  );
}

export function parseArgs(argv: string[]): ExtractArgs {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    if (arg !== "--from" && arg !== "--out") {
      throw new UsageError(`Unknown option: ${arg}`);
    }
    const value = argv[++i];
    if (value === undefined) {
      throw new UsageError(`Option ${arg} needs a value`);
    }
    flags[arg] = value;
  }

  const [command] = positionals;
  if (command === undefined) throw new UsageError(USAGE);
  if (command !== "extract") {
    throw new UsageError(`Unknown command: ${command}`);
  }

  const from = flags["--from"];
  if (from !== undefined && !isRealDate(from)) {
    throw new UsageError(
      `--from must be a real date in YYYY-MM-DD form, got ${from}`,
    );
  }

  return {
    command,
    ...(from !== undefined && { from }),
    out: flags["--out"] ?? "snapshots",
  };
}
