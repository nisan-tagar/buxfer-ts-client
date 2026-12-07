import "dotenv/config";
import fs from "fs";
import path from "path";
import { EtlArgs, parseArgs, UsageError, USAGE } from "./args";
import { extractSnapshot, productionDeps } from "./extract";
import { EtlConfig, loadEtlConfig } from "./config";
import { GoaldyClient } from "./goaldy/client";
import { loadSnapshot } from "./load/load";
import { renderReport, writeReport } from "./load/report";
import { readSnapshot, resolveSnapshotDir, writeSnapshot } from "./snapshot";

async function extractTo(from: string | undefined, out: string) {
  const { BUXFER_EMAIL, BUXFER_PASSWORD } = process.env;
  if (!BUXFER_EMAIL || !BUXFER_PASSWORD) {
    throw new Error(
      "BUXFER_EMAIL and BUXFER_PASSWORD must be set in environment / .env file.",
    );
  }
  const outDir = path.resolve(process.cwd(), out);
  // Fail on an unwritable --out now, not after the full network pull.
  await fs.promises.mkdir(outDir, { recursive: true });
  const snapshot = await extractSnapshot(
    productionDeps({ BUXFER_EMAIL, BUXFER_PASSWORD }),
    { from },
  );
  const dir = await writeSnapshot(outDir, snapshot);
  for (const [name, count] of Object.entries(snapshot.manifest.counts)) {
    console.log(`${name} ${count}`);
  }
  console.log(`Snapshot written to ${dir}`);
  return dir;
}

/** Reads config.etl.jsonc and the token; throws before any network call. */
function goaldyFromConfig(): { config: EtlConfig; api: GoaldyClient } {
  const config = loadEtlConfig();
  const token = process.env[config.goaldy.tokenEnv];
  if (!token) {
    throw new Error(
      `${config.goaldy.tokenEnv} must be set in environment / .env file.`,
    );
  }
  return { config, api: new GoaldyClient(config.goaldy.baseUrl, token) };
}

async function loadFrom(
  dir: string,
  args: Extract<EtlArgs, { command: "load" | "run" }>,
  { config, api }: ReturnType<typeof goaldyFromConfig>,
): Promise<void> {
  const snapshot = await readSnapshot(dir);
  const report = await loadSnapshot(api, snapshot, config, {
    dryRun: args.dryRun,
    reset: args.reset,
    tags: args.tags ?? config.load.tags,
    skip: args.skip,
    log: (line) => console.log(line),
  });
  if (args.dryRun) console.log("\nDRY RUN — nothing written");
  console.log(renderReport(report));
  if (!args.dryRun) await writeReport(dir, report);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "extract") {
    await extractTo(args.from, args.out);
  } else if (args.command === "run") {
    const goaldy = goaldyFromConfig();
    const dir = await extractTo(args.from, args.out);
    await loadFrom(dir, args, goaldy);
  } else {
    const goaldy = goaldyFromConfig();
    const dir = await resolveSnapshotDir(
      path.resolve(process.cwd(), args.out),
      args.snapshot,
    );
    await loadFrom(dir, args, goaldy);
  }
}

main().catch((err: Error) => {
  if (err instanceof UsageError) {
    console.error(err.message);
    console.error(USAGE);
    process.exit(2);
  }
  // RefusalError and GoaldyHttpError carry their full explanation in the message.
  console.error(err.message);
  process.exit(1);
});
