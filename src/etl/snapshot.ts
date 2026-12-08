import * as fs from "fs";
import * as path from "path";
import {
  BuxferAccount,
  BuxferBudget,
  BuxferRule,
  BuxferTag,
  BuxferTransaction,
} from "../interface";
import { BuxferAccountDetails } from "../apix/accounts";

type Id = string | number;

/** Buxfer returns numeric ids; the library's public types say string. */
export type SnapshotAccount = Omit<BuxferAccount, "id"> & {
  id: Id;
  details: BuxferAccountDetails | null;
};

/** `name` is the full path ("Kids / Activities"), `relativeName` the leaf. */
export type SnapshotTag = Omit<BuxferTag, "id" | "parentId"> & {
  id: Id;
  parentId: Id | null;
};

export type SnapshotBudget = BuxferBudget;

export interface SnapshotManifest {
  pulledAt: string;
  range: { from: string } | null;
  counts: {
    accounts: number;
    tags: number;
    transactions: number;
    rules: number;
    budgets: number;
  };
  libraryVersion: string;
  defaultCurrency: string | null;
}

export interface Snapshot {
  manifest: SnapshotManifest;
  accounts: SnapshotAccount[];
  tags: SnapshotTag[];
  transactions: BuxferTransaction[];
  rules: BuxferRule[];
  budgets: SnapshotBudget[];
}

export const FILE_KEYS = [
  "manifest",
  "accounts",
  "tags",
  "transactions",
  "rules",
  "budgets",
] as const;

export function snapshotDirName(pulledAt: string): string {
  return pulledAt.replace(/:/g, "-");
}

export async function writeSnapshot(
  rootDir: string,
  snapshot: Snapshot,
): Promise<string> {
  const finalDir = path.join(
    rootDir,
    snapshotDirName(snapshot.manifest.pulledAt),
  );
  const tmpDir = finalDir + ".tmp";
  await fs.promises.mkdir(rootDir, { recursive: true });
  await fs.promises.rm(tmpDir, { recursive: true, force: true });
  try {
    await fs.promises.mkdir(tmpDir);
    for (const key of FILE_KEYS) {
      await fs.promises.writeFile(
        path.join(tmpDir, `${key}.json`),
        JSON.stringify(snapshot[key], null, 2) + "\n",
      );
    }
    await fs.promises.rename(tmpDir, finalDir);
  } catch (err) {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
    throw err;
  }
  return finalDir;
}

export async function readSnapshot(dir: string): Promise<Snapshot> {
  const [manifest, accounts, tags, transactions, rules, budgets] =
    await Promise.all(
      FILE_KEYS.map(async (key) =>
        JSON.parse(
          await fs.promises.readFile(path.join(dir, `${key}.json`), "utf8"),
        ),
      ),
    );
  return { manifest, accounts, tags, transactions, rules, budgets };
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

export async function resolveSnapshotDir(
  rootDir: string,
  ref: "latest" | string,
): Promise<string> {
  if (ref !== "latest") {
    if (!(await isDirectory(ref))) {
      throw new Error(`Snapshot directory not found: ${ref}`);
    }
    return ref;
  }
  let entries: fs.Dirent[] = [];
  try {
    entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
  } catch {
    // a missing root is the same as an empty one
  }
  const names = entries
    .filter((e) => e.isDirectory() && !e.name.endsWith(".tmp"))
    .map((e) => e.name)
    .sort();
  if (names.length === 0) {
    throw new Error(`No snapshots found in ${rootDir}`);
  }
  return path.join(rootDir, names[names.length - 1]);
}
