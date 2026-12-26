import { PgBoss } from "pg-boss";

export const QUEUE_NAMES = {
  sourcingResearch: "sourcing_research",
  rfqReplyParser: "rfq_reply_parser",
  itineraryBuilder: "itinerary_builder",
  memoryConsolidator: "memory_consolidator",
  cohortDrafter: "cohort_drafter",
  supplierRfq: "supplier_rfq",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface JobQueueOptions {
  onError?: (error: Error) => void;
}

/**
 * Starts pg-boss against DATABASE_DIRECT_URL under the isolated "pgboss" schema
 * and ensures all required Travel Agency OS queues exist.
 */
export async function createJobQueue(
  directUrl: string,
  options: JobQueueOptions = {},
): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: directUrl,
    schema: "pgboss",
  });
  boss.on(
    "error",
    options.onError ??
      ((error) => {
        console.error("[pg-boss]", error);
      }),
  );
  await boss.start();
  try {
    for (const queueName of Object.values(QUEUE_NAMES)) {
      await boss.createQueue(queueName);
    }
  } catch (error) {
    await boss.stop({ graceful: false }).catch((stopError) => {
      console.error("[pg-boss] failed to stop after init error", stopError);
    });
    throw error;
  }
  return boss;
}
