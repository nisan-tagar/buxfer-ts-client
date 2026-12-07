import { GoaldyApi, IngestItem } from "../goaldy/api";
import { LoadReport } from "./report";

/** Sequential on purpose: an error aborts, leaving earlier batches written. */
export async function loadTransactions(
  api: GoaldyApi,
  batches: IngestItem[][],
  tagsMode: "keep" | "replace",
): Promise<
  LoadReport["transactions"] & { transfers: LoadReport["transfers"] }
> {
  const out: LoadReport["transactions"] & {
    transfers: LoadReport["transfers"];
  } = {
    created: 0,
    skipped: 0,
    errors: [],
    warnings: 0,
    toReconcile: 0,
    withheld: {},
    untaggedAmbiguous: 0,
    transfers: {
      hintedLinked: 0,
      alreadyLinked: 0,
      unresolved: [],
      matcherToReview: 0,
    },
  };
  let offset = 0;
  for (const batch of batches) {
    const r = await api.ingest(batch, { onExisting: { tags: tagsMode } });
    out.created += r.created;
    out.skipped += r.skipped;
    out.toReconcile += r.toReconcile;
    out.warnings += r.warnings.length;
    for (const e of r.errors) {
      out.errors.push({ index: e.index + offset, message: e.message });
    }
    out.transfers.hintedLinked += r.transfers.hinted?.linked ?? 0;
    out.transfers.alreadyLinked += r.transfers.hinted?.alreadyLinked ?? 0;
    out.transfers.unresolved.push(...(r.transfers.hinted?.unresolved ?? []));
    out.transfers.matcherToReview += r.transfers.toReview;
    offset += batch.length;
  }
  return out;
}
