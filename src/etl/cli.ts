import "dotenv/config";
import path from "path";
import { parseArgs, UsageError, USAGE } from "./args";
import { extractSnapshot, productionDeps } from "./extract";
import { writeSnapshot } from "./snapshot";

async function main(): Promise<void> {
  const { from, out } = parseArgs(process.argv.slice(2));

  const { BUXFER_EMAIL, BUXFER_PASSWORD } = process.env;
  if (!BUXFER_EMAIL || !BUXFER_PASSWORD) {
    throw new Error(
      "BUXFER_EMAIL and BUXFER_PASSWORD must be set in environment / .env file.",
    );
  }

  const snapshot = await extractSnapshot(
    productionDeps({ BUXFER_EMAIL, BUXFER_PASSWORD }),
    { from },
  );
  const dir = await writeSnapshot(path.resolve(process.cwd(), out), snapshot);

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
