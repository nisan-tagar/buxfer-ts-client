import { ApixHttp, APIX_BASE_URL, APIX_USER_AGENT } from "./http";
import { ApixPage, fetchAllItems } from "./paging";
import { WebSession } from "./session";

export interface BuxferAccountDetails {
  id: number;
  type: number;
  typeName: string;
  sectionName: string;
  status: string;
  currency: string | null;
  bank: { id: number; name: string } | null;
}

interface RawAccount {
  id: number;
  type: number;
  typeName: string;
  sectionName: string;
  status: string;
  currency: string | null;
  bank?: { id: number; name: string } | null;
}

export async function fetchAccountDetails(
  session: WebSession,
  http: ApixHttp,
): Promise<BuxferAccountDetails[]> {
  const items = await fetchAllItems<RawAccount>(async (navStart) => {
    const res = await http.get<ApixPage<RawAccount>>(
      `${APIX_BASE_URL}/apix/accounts?navStart=${navStart}`,
      {
        headers: {
          cookie: session.cookie,
          accept: "application/json",
          "user-agent": APIX_USER_AGENT,
        },
      },
    );
    return res.data;
  });
  return items.map((a) => ({
    id: a.id,
    type: a.type,
    typeName: a.typeName,
    sectionName: a.sectionName,
    status: a.status,
    currency: a.currency ?? null,
    bank: a.bank ? { id: a.bank.id, name: a.bank.name } : null,
  }));
}
