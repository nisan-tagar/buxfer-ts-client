import { apixGetPage } from "./get";
import { ApixHttp } from "./http";
import { fetchAllItems } from "./paging";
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
  const items = await fetchAllItems<RawAccount>((navStart) =>
    apixGetPage<RawAccount>(
      session,
      http,
      `/apix/accounts?navStart=${navStart}`,
    ),
  );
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
