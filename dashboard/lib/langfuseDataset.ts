import { getClient } from "@/lib/langfuseClient";

/** One item of a Langfuse dataset (the agent's variant matrix). */
export interface DatasetRecord {
  id: string;
  datasetName: string;
  input: unknown;
  expectedOutput: unknown;
  metadata: Record<string, unknown>;
}

// Upsert one dataset item. No-op when keys are absent (local/dev). The same id
// re-upserts (Langfuse upserts dataset items on `id`), so writing an item again updates
// it in place rather than duplicating it.
export async function upsertDatasetRecord(item: DatasetRecord): Promise<void> {
  const c = getClient();
  if (c === null) return;
  // Ensure the dataset exists (idempotent; ignore "already exists").
  try {
    await c.api.datasets.create({ name: item.datasetName });
  } catch {
    /* dataset already exists */
  }
  await c.api.datasetItems.create({
    datasetName: item.datasetName,
    id: item.id,
    input: item.input,
    expectedOutput: item.expectedOutput,
    metadata: item.metadata,
  });
}
