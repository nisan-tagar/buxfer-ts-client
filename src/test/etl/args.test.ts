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
    expect(() => parseArgs(["load"])).toThrow(UsageError));

  it("refuses a missing command", () =>
    expect(() => parseArgs([])).toThrow(UsageError));

  it("refuses an unknown flag", () =>
    expect(() => parseArgs(["extract", "--nope", "1"])).toThrow(
      "Unknown option: --nope",
    ));

  it("refuses a flag with no value", () =>
    expect(() => parseArgs(["extract", "--out"])).toThrow(UsageError));
});
