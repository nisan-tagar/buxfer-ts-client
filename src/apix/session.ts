import { APIX_BASE_URL, APIX_USER_AGENT, ApixHttp } from "./http";

export interface WebSession {
  cookie: string;
}

export class ApixLoginError extends Error {}

export async function loginWebSession(
  email: string,
  password: string,
  http: ApixHttp,
): Promise<WebSession> {
  const res = await http.post<{ error?: { message?: string } }>(
    `${APIX_BASE_URL}/apix/session`,
    { email, password },
    {
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": APIX_USER_AGENT,
      },
    },
  );
  if (res.data?.error) {
    throw new ApixLoginError(
      res.data.error.message ?? "Buxfer web login failed",
    );
  }
  const setCookie = res.headers["set-cookie"];
  const values = Array.isArray(setCookie)
    ? (setCookie as string[])
    : typeof setCookie === "string"
      ? [setCookie]
      : [];
  const cookie = values.map((c) => c.split(";")[0]).join("; ");
  if (!cookie) {
    throw new ApixLoginError("Buxfer web login returned no session cookie");
  }
  return { cookie };
}
