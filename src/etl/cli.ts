import "dotenv/config";
import fs from "fs";
import path from "path";
import { parseArgs, UsageError, USAGE } from "./args";
import { extractSnapshot, productionDeps } from "./extract";
import { writeSnapshot } from "./snapshot";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  // load/run are wired in a later task.
  if (args.command !== "extract") {
    throw new UsageError(`${args.command} is not wired yet`);
  }
  const { from, out } = args;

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
}

main().catch((err: Error) => {
  if (err instanceof UsageError) {
    console.error(err.message);
    console.error(USAGE);
    process.exit(2);
  }
  console.error(err.message);
  process.exit(1);
});
