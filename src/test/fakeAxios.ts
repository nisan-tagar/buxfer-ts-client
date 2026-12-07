import { AxiosInstance, AxiosRequestConfig } from "axios";

export interface FakeCall extends AxiosRequestConfig {
  params: Record<string, any>;
}

export type FakeAxios = AxiosInstance & {
  calls: FakeCall[];
  pagesRequested(endpoint: string): number[];
};

export function fakeAxios(responses: { transactions: unknown[] }): FakeAxios {
  const calls: FakeCall[] = [];
  let transactionRequests = 0;

  const endpointOf = (config: AxiosRequestConfig) =>
    String(config.url).split("/").pop();

  const fake = {
    calls,
    async request(config: AxiosRequestConfig) {
      calls.push(config as FakeCall);
      const endpoint = endpointOf(config);
      if (endpoint === "login") {
        return { data: { response: { token: "t" } } };
      }
      if (endpoint === "transactions") {
        const page = responses.transactions[transactionRequests++];
        if (page === undefined) {
          throw new Error(
            `fakeAxios: no canned response for transactions request #${transactionRequests}`,
          );
        }
        return { data: { response: page } };
      }
      throw new Error(`fakeAxios: unexpected endpoint ${config.url}`);
    },
    pagesRequested(endpoint: string): number[] {
      return calls
        .filter((c) => endpointOf(c) === endpoint)
        .map((c) => c.params.page);
    },
  };
  return fake as unknown as FakeAxios;
}

export function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

export function rows(from: number, to: number) {
  return range(from, to).map((id) => ({
    id,
    description: "r",
    date: "2026-01-01",
    amount: 1,
    accountId: 1,
    type: "expense",
    status: "cleared",
  }));
}
