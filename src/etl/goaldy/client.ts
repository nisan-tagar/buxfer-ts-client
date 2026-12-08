import {
  BalanceResult,
  GoaldyAccount,
  GoaldyApi,
  GoaldyTag,
  IngestItem,
  IngestResult,
} from "./api";

export class GoaldyHttpError extends Error {
  constructor(
    public method: string,
    public path: string,
    public status: number,
    public body: unknown,
  ) {
    super(`Goaldy ${method} ${path} -> ${status}: ${JSON.stringify(body)}`);
    this.name = "GoaldyHttpError";
  }
}

interface TagNodeLike {
  id: string;
  parentId?: string | null;
  name: string;
  path: string;
  children?: TagNodeLike[];
}

export class GoaldyClient implements GoaldyApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await this.fetchImpl(this.baseUrl + path, init);
    const text = await res.text();
    let parsed: unknown = text;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    } else {
      parsed = undefined;
    }
    if (!res.ok) throw new GoaldyHttpError(method, path, res.status, parsed);
    return parsed as T;
  }

  async listAccounts(): Promise<GoaldyAccount[]> {
    const live = await this.request<{ data: GoaldyAccount[] }>(
      "GET",
      "/api/accounts",
    );
    const archived = await this.request<{ data: GoaldyAccount[] }>(
      "GET",
      "/api/accounts?archived=1",
    );
    const seen = new Set(live.data.map((a) => a.id));
    return [...live.data, ...archived.data.filter((a) => !seen.has(a.id))];
  }

  createAccount(a: {
    name: string;
    type: string;
    currency: string;
    institution: string | null;
    accountNumber: string | null;
  }): Promise<GoaldyAccount> {
    return this.request("POST", "/api/accounts", a);
  }

  patchAccount(
    id: string,
    patch: { accountNumber?: string },
  ): Promise<GoaldyAccount> {
    return this.request("PATCH", `/api/accounts/${id}`, patch);
  }

  async archiveAccount(id: string): Promise<void> {
    await this.request("POST", `/api/accounts/${id}/archive`);
  }

  async tagTree(): Promise<GoaldyTag[]> {
    const nodes = await this.request<TagNodeLike[]>("GET", "/api/tags/tree");
    const out: GoaldyTag[] = [];
    const walk = (list: TagNodeLike[], parentId: string | null) => {
      for (const n of list) {
        out.push({
          id: n.id,
          parentId: n.parentId !== undefined ? n.parentId : parentId,
          name: n.name,
          path: n.path,
        });
        if (n.children?.length) walk(n.children, n.id);
      }
    };
    walk(nodes, null);
    return out;
  }

  async createTag(t: {
    name: string;
    parentId: string | null;
  }): Promise<GoaldyTag> {
    const created = await this.request<{ id: string }>("POST", "/api/tags", {
      name: t.name,
      parentId: t.parentId,
      color: null,
      icon: null,
    });
    // POST returns the bare Tag (no path); the tree carries the path.
    const tag = (await this.tagTree()).find((n) => n.id === created.id);
    if (!tag) throw new Error(`created tag ${created.id} missing from tree`);
    return tag;
  }

  ingest(
    items: IngestItem[],
    options: { onExisting: { tags: "keep" | "replace" } },
  ): Promise<IngestResult> {
    return this.request("POST", "/api/transactions", { items, options });
  }

  putBalance(
    accountId: string,
    obs: {
      asOfDate: string;
      value: number;
      method: "auto";
      source: "scraper";
    },
  ): Promise<BalanceResult> {
    return this.request("PUT", `/api/accounts/${accountId}/balance`, obs);
  }

  putValuations(
    accountId: string,
    rows: { asOfDate: string; value: number }[],
  ): Promise<{ created: number; updated: number; unchanged: number }> {
    return this.request("PUT", `/api/accounts/${accountId}/valuations`, rows);
  }

  async getBudget(tagId: string): Promise<{
    amount: number;
    currency: string;
    period: string;
    type: "expense" | "income" | null;
  } | null> {
    const res = await this.request<{
      status: {
        generation: {
          amount: number;
          currency: string;
          period: string;
          type: "expense" | "income" | null;
        };
      } | null;
    }>("GET", `/api/tags/${tagId}/budget`);
    const g = res.status?.generation;
    return g
      ? {
          amount: g.amount,
          currency: g.currency,
          period: g.period,
          type: g.type,
        }
      : null;
  }

  async putBudget(
    tagId: string,
    b: {
      amount: number;
      currency: string;
      period: string;
      type: "expense" | "income";
    },
  ): Promise<void> {
    await this.request("PUT", `/api/tags/${tagId}/budget`, b);
  }

  async deleteFinancialData(): Promise<void> {
    await this.request("DELETE", "/api/data", { confirm: "DELETE" });
  }
}
