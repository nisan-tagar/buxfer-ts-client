import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ConfigError, loadEtlConfig } from "../../etl/config";

function write(content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "etl-config-"));
  const file = path.join(dir, "config.etl.jsonc");
  fs.writeFileSync(file, content);
  return file;
}

describe("loadEtlConfig", () => {
  it("parses a full JSONC file", () => {
    const file = write(`{
      // comment
      "goaldy": { "baseUrl": "https://api.goaldy.test", "tokenEnv": "GOALDY_TOKEN" },
      "load": { "tags": "keep" },
      "accounts": { "1": "skip", "2": { "goaldyAccountId": "g-2" } }
    }`);
    expect(loadEtlConfig(file)).toEqual({
      goaldy: { baseUrl: "https://api.goaldy.test", tokenEnv: "GOALDY_TOKEN" },
      load: { tags: "keep" },
      accounts: { "1": "skip", "2": { goaldyAccountId: "g-2" } },
    });
  });

  it("applies defaults", () => {
    const file = write(
      `{ "goaldy": { "baseUrl": "https://x.test", "tokenEnv": "T" } }`,
    );
    const c = loadEtlConfig(file);
    expect(c.load.tags).toBe("replace");
    expect(c.accounts).toEqual({});
  });

  it("names a missing goaldy.baseUrl", () => {
    const file = write(`{ "goaldy": { "tokenEnv": "T" } }`);
    expect(() => loadEtlConfig(file)).toThrow(ConfigError);
    expect(() => loadEtlConfig(file)).toThrow(
      "config.etl.jsonc: goaldy.baseUrl is required",
    );
  });

  it("names a missing goaldy.tokenEnv", () =>
    expect(() =>
      loadEtlConfig(write(`{ "goaldy": { "baseUrl": "https://x.test" } }`)),
    ).toThrow("goaldy.tokenEnv"));

  it("refuses an unparsable baseUrl", () =>
    expect(() =>
      loadEtlConfig(
        write(`{ "goaldy": { "baseUrl": "nope", "tokenEnv": "T" } }`),
      ),
    ).toThrow("goaldy.baseUrl"));

  it("accepts load.tags none", () =>
    expect(
      loadEtlConfig(
        write(
          `{ "goaldy": { "baseUrl": "https://x.test", "tokenEnv": "T" }, "load": { "tags": "none" } }`,
        ),
      ).load.tags,
    ).toBe("none"));

  it("refuses a bad load.tags", () =>
    expect(() =>
      loadEtlConfig(
        write(
          `{ "goaldy": { "baseUrl": "https://x.test", "tokenEnv": "T" }, "load": { "tags": "x" } }`,
        ),
      ),
    ).toThrow("load.tags"));

  it.each([[`"nope"`], `{ "goaldyAccountId": "" }`, `{}`, `5`])(
    "refuses an unknown account shape %s",
    (v) =>
      expect(() =>
        loadEtlConfig(
          write(
            `{ "goaldy": { "baseUrl": "https://x.test", "tokenEnv": "T" }, "accounts": { "7": ${v} } }`,
          ),
        ),
      ).toThrow("accounts.7"),
  );

  it("names the path of a missing file", () =>
    expect(() => loadEtlConfig("/nonexistent/config.etl.jsonc")).toThrow(
      "/nonexistent/config.etl.jsonc",
    ));

  describe("accounts create entries", () => {
    const withAccounts = (a: string) =>
      write(
        `{ "goaldy": { "baseUrl": "https://x.test", "tokenEnv": "T" }, "accounts": ${a} }`,
      );
    it("parses a create entry", () => {
      const c = loadEtlConfig(
        withAccounts(
          `{ "7": { "create": { "type": "savings", "currency": "EUR" } },
             "8": { "create": { "name": "N", "type": "loan", "currency": "ILS", "archived": false } } }`,
        ),
      );
      expect(c.accounts).toEqual({
        "7": { create: { type: "savings", currency: "EUR" } },
        "8": {
          create: { name: "N", type: "loan", currency: "ILS", archived: false },
        },
      });
    });
    it("names the id for a bad type", () => {
      expect(() =>
        loadEtlConfig(
          withAccounts(
            `{ "7": { "create": { "type": "crypto", "currency": "EUR" } } }`,
          ),
        ),
      ).toThrow(/accounts\.7.*type/);
    });
    it("names the id for an empty currency", () => {
      expect(() =>
        loadEtlConfig(
          withAccounts(
            `{ "7": { "create": { "type": "loan", "currency": " " } } }`,
          ),
        ),
      ).toThrow(/accounts\.7.*currency/);
    });
  });
});
