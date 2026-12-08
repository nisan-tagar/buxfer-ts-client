import { parseArgs, UsageError } from "../../etl/args";

describe("parseArgs", () => {
  it("parses extract with defaults", () =>
    expect(parseArgs(["extract"])).toEqual({
      command: "extract",
      out: "snapshots",
    }));

  it("accepts --from and --out", () =>
    expect(
      parseArgs(["extract", "--from", "2024-01-01", "--out", "x"]),
    ).toEqual({ command: "extract", from: "2024-01-01", out: "x" }));

  it.each([["2026-13-01"], ["yesterday"], ["2026-1-5"]])(
    "refuses --from %s before anything runs",
    (bad) => {
      expect(() => parseArgs(["extract", "--from", bad])).toThrow(UsageError);
      expect(() => parseArgs(["extract", "--from", bad])).toThrow("--from");
    },
  );

  it("refuses an unknown command", () =>
    expect(() => parseArgs(["bogus"])).toThrow(UsageError));

  it("refuses a missing command", () =>
    expect(() => parseArgs([])).toThrow(UsageError));

  it("refuses an unknown flag", () =>
    expect(() => parseArgs(["extract", "--nope", "1"])).toThrow(
      "Unknown option: --nope",
    ));

  it("refuses a flag with no value", () =>
    expect(() => parseArgs(["extract", "--out"])).toThrow(UsageError));

  it("parses load with every flag", () =>
    expect(
      parseArgs([
        "load",
        "--snapshot",
        "latest",
        "--tags",
        "keep",
        "--dry-run",
        "--reset",
        "--skip",
        "budgets",
        "--skip",
        "balances",
      ]),
    ).toEqual({
      command: "load",
      snapshot: "latest",
      tags: "keep",
      dryRun: true,
      reset: true,
      skip: new Set(["budgets", "balances"]),
      out: "snapshots",
    }));

  it("defaults load flags", () =>
    expect(parseArgs(["load", "--snapshot", "d"])).toEqual({
      command: "load",
      snapshot: "d",
      dryRun: false,
      reset: false,
      skip: new Set(),
      out: "snapshots",
    }));

  it("requires --snapshot for load", () => {
    expect(() => parseArgs(["load"])).toThrow(UsageError);
    expect(() => parseArgs(["load"])).toThrow(
      "--snapshot is required for load",
    );
  });

  it("accepts --tags none", () =>
    expect(
      parseArgs(["load", "--snapshot", "x", "--tags", "none"]),
    ).toMatchObject({ tags: "none" }));

  it("refuses a bad --tags", () =>
    expect(() =>
      parseArgs(["load", "--snapshot", "x", "--tags", "bogus"]),
    ).toThrow(UsageError));

  it("refuses a bad --skip", () =>
    expect(() =>
      parseArgs(["load", "--snapshot", "x", "--skip", "bogus"]),
    ).toThrow(UsageError));

  it("parses run", () =>
    expect(parseArgs(["run", "--from", "2024-01-01", "--dry-run"])).toEqual({
      command: "run",
      from: "2024-01-01",
      dryRun: true,
      reset: false,
      skip: new Set(),
      out: "snapshots",
    }));

  it("refuses --snapshot on run and --from on load", () => {
    expect(() => parseArgs(["run", "--snapshot", "x"])).toThrow(UsageError);
    expect(() =>
      parseArgs(["load", "--snapshot", "x", "--from", "2024-01-01"]),
    ).toThrow(UsageError);
  });
});
