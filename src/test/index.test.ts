import * as buxferTsClient from "../index";

describe("package entry point", () => {
  it("should let consumers build transaction query parameters, as documented in the README", () => {
    const entryPoint = buxferTsClient as Record<string, any>;
    const queryParams = new entryPoint.GetTransactionsQueryParameters();
    queryParams.startDate = "2024-01-01";
    queryParams.tagName = "my-tag";

    const record = queryParams.getAttributesAsRecord();
    expect(record.startDate).toBe("2024-01-01");
    expect(record.tagName).toBe("my-tag");
  });

  it("exports extractRules and keeps scrapeAllRules as a deprecated alias of it", () => {
    const entryPoint = buxferTsClient as Record<string, any>;
    expect(typeof entryPoint.extractRules).toBe("function");
    expect(entryPoint.scrapeAllRules).toBe(entryPoint.extractRules);
  });

  it("exports the extract API", () => {
    const entryPoint = buxferTsClient as Record<string, any>;
    for (const n of [
      "extractSnapshot",
      "writeSnapshot",
      "readSnapshot",
      "resolveSnapshotDir",
      "loadSnapshot",
      "renderReport",
      "GoaldyClient",
      "GoaldyHttpError",
      "RefusalError",
      "extractRules",
      "BuxferPagingError",
      "ApixLoginError",
      "ApixRequestError",
    ]) {
      expect(typeof entryPoint[n]).toBe("function");
    }
  });
});
