import { ApixHttp, ApixResponse } from "../../apix/http";

type Script = ApixResponse | ApixResponse[];

export interface RecordedCall {
  url: string;
  body?: unknown;
  config: { headers: Record<string, string> };
}

export type FakeHttp = ApixHttp & {
  calls: { get: RecordedCall[]; post: RecordedCall[] };
};

export function fakeHttp(script: { get?: Script; post?: Script }): FakeHttp {
  const calls: FakeHttp["calls"] = { get: [], post: [] };
  const answer = (method: "get" | "post"): ApixResponse => {
    const s = script[method];
    if (!s) throw new Error(`fakeHttp: no scripted ${method} response`);
    if (!Array.isArray(s)) return s;
    const next = s[calls[method].length - 1];
    if (!next) throw new Error(`fakeHttp: ${method} script exhausted`);
    return next;
  };
  return {
    calls,
    async get<T>(url: string, config: { headers: Record<string, string> }) {
      calls.get.push({ url, config });
      return answer("get") as ApixResponse<T>;
    },
    async post<T>(
      url: string,
      body: unknown,
      config: { headers: Record<string, string> },
    ) {
      calls.post.push({ url, body, config });
      return answer("post") as ApixResponse<T>;
    },
  };
}
