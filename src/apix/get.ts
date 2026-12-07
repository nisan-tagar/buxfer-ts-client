import { ApixHttp, APIX_BASE_URL, APIX_USER_AGENT } from "./http";
import { ApixPage } from "./paging";
import { WebSession } from "./session";

export class ApixRequestError extends Error {
  constructor(
    public path: string,
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApixRequestError";
  }
}

export async function apixGetPage<T>(
  session: WebSession,
  http: ApixHttp,
  path: string,
): Promise<ApixPage<T>> {
  const res = await http.get<ApixPage<T>>(`${APIX_BASE_URL}${path}`, {
    headers: {
      cookie: session.cookie,
      accept: "application/json",
      "user-agent": APIX_USER_AGENT,
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new ApixRequestError(
      path,
      res.status,
      `Buxfer internal API GET ${path} returned HTTP ${res.status}`,
    );
  }
  if (!res.data || !Array.isArray(res.data.items)) {
    throw new ApixRequestError(
      path,
      res.status,
      `Buxfer internal API GET ${path} returned no item list (status ${res.status})`,
    );
  }
  return res.data;
}
