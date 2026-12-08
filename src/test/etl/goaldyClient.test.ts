import { GoaldyClient, GoaldyHttpError } from "../../etl/goaldy/client";

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: { status: number; body: unknown }[]): {
  fetchImpl: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const queue = [...responses];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = queue.shift() ?? { status: 500, body: { error: "no response" } };
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const headerOf = (c: Call, name: string) =>
  new Headers(c.init.headers as HeadersInit).get(name);

describe("GoaldyClient", () => {
  it("sends the bearer token and JSON body, and unwraps list envelopes", async () => {
    const acct = { id: "a1", name: "A" };
    const { fetchImpl, calls } = fakeFetch([
      { status: 200, body: { data: [acct], total: 1, limit: 50, offset: 0 } },
      { status: 200, body: { data: [], total: 0, limit: 50, offset: 0 } },
    ]);
    const client = new GoaldyClient("http://g.test/", "t", fetchImpl);
    const out = await client.listAccounts();
    expect(out).toEqual([acct]);
    expect(calls[0].url).toBe("http://g.test/api/accounts");
    expect(calls[0].init.method).toBe("GET");
    expect(headerOf(calls[0], "authorization")).toBe("Bearer t");
    expect(calls[1].url).toBe("http://g.test/api/accounts?archived=1");
  });

  it("posts ingest with the options envelope and returns the result as-is", async () => {
    const result = { created: 1, skipped: 0, ids: ["x"] };
    const { fetchImpl, calls } = fakeFetch([{ status: 201, body: result }]);
    const client = new GoaldyClient("http://g.test", "t", fetchImpl);
    const items = [{ account_id: "a", date: "2024-01-01", amount: 5 }];
    const options = { onExisting: { tags: "keep" as const } };
    const out = await client.ingest(items, options);
    expect(out).toEqual(result);
    expect(calls[0].url).toBe("http://g.test/api/transactions");
    expect(calls[0].init.method).toBe("POST");
    expect(headerOf(calls[0], "content-type")).toBe("application/json");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      items,
      options,
    });
  });

  it("turns a non-2xx into GoaldyHttpError carrying method, path, status and body", async () => {
    const { fetchImpl } = fakeFetch([
      { status: 409, body: { error: "already-on-ledger" } },
    ]);
    const client = new GoaldyClient("http://g.test", "t", fetchImpl);
    const err = await client
      .putBalance("a1", {
        asOfDate: "2024-01-01",
        value: 1,
        method: "auto",
        source: "scraper",
      })
      .catch((e: any) => e);
    expect(err).toBeInstanceOf(GoaldyHttpError);
    expect(err.method).toBe("PUT");
    expect(err.path).toBe("/api/accounts/a1/balance");
    expect(err.status).toBe(409);
    expect(err.body).toEqual({ error: "already-on-ledger" });
  });

  it("deleteFinancialData sends { confirm: 'DELETE' }", async () => {
    const { fetchImpl, calls } = fakeFetch([{ status: 200, body: {} }]);
    const client = new GoaldyClient("http://g.test", "t", fetchImpl);
    await client.deleteFinancialData();
    expect(calls[0].url).toBe("http://g.test/api/data");
    expect(calls[0].init.method).toBe("DELETE");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      confirm: "DELETE",
    });
  });
});
