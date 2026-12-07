import * as buxferTsClient from "../index";

// jsdom pulls in ESM-only dependencies that jest can't load, and nothing here scrapes HTML
jest.mock("jsdom", () => ({ JSDOM: class {} }));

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
});
