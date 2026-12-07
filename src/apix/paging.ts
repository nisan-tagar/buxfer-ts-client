export interface ApixPage<T> {
  items: T[];
  numTotalItems: number | string;
  listSize?: number | string;
  navStart?: number | string;
}

/**
 * Collects every item of a Buxfer internal-API list by walking `navStart`
 * (1-based, advanced by the number of items received) until the reported
 * total is reached or a page comes back empty.
 */
export async function fetchAllItems<T>(
  fetchPage: (navStart: number) => Promise<ApixPage<T>>,
): Promise<T[]> {
  const all: T[] = [];
  let navStart = 1;
  for (;;) {
    const page = await fetchPage(navStart);
    if (page.items.length === 0) {
      break;
    }
    all.push(...page.items);
    navStart += page.items.length;
    if (all.length >= Number(page.numTotalItems)) {
      break;
    }
  }
  return all;
}
