import {
  generateFixtureSnapshot,
  writeFixtureFiles,
} from "../src/etl/fixture/genSnapshotFixture";

const dir = process.argv[2] ?? "src/test/fixtures/snapshot";

writeFixtureFiles(dir, generateFixtureSnapshot()).then(
  () => console.log(`Wrote synthetic snapshot fixture to ${dir}`),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
