import axios from "axios";

export interface ApixResponse<T = unknown> {
  status: number;
  headers: Record<string, unknown>;
  data: T;
}

export interface ApixHttp {
  get<T = unknown>(
    url: string,
    config: { headers: Record<string, string> },
  ): Promise<ApixResponse<T>>;
  post<T = unknown>(
    url: string,
    body: unknown,
    config: { headers: Record<string, string> },
  ): Promise<ApixResponse<T>>;
}

export const APIX_BASE_URL = "https://www.buxfer.com";

export const APIX_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

export function axiosApixHttp(): ApixHttp {
  const client = axios.create({
    maxRedirects: 0,
    validateStatus: () => true,
  });
  return {
    async get<T>(url: string, config: { headers: Record<string, string> }) {
      const res = await client.get<T>(url, { headers: config.headers });
      return {
        status: res.status,
        headers: { ...res.headers },
        data: res.data,
      };
    },
    async post<T>(
      url: string,
      body: unknown,
      config: { headers: Record<string, string> },
    ) {
      const res = await client.post<T>(url, body, { headers: config.headers });
      return {
        status: res.status,
        headers: { ...res.headers },
        data: res.data,
      };
    },
  };
}
