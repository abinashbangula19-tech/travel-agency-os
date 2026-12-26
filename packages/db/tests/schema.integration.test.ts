import { asc, cosineDistance, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agentMemories,
  createDirectDb,
  createJobQueue,
  createPooledDb,
  QUEUE_NAMES,
  quotes,
  supplierRfqs,
  travelers,
  tripInquiries,
  type DbClient,
} from "../src/index.js";

const TEST_DB_URL =
  process.env.TEST_DATABASE_DIRECT_URL ??
  "postgresql://travelos:travelos_test@127.0.0.1:5439/travelos_test";

const MIGRATIONS_FOLDER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);

const EXPECTED_TABLES = [
  "travelers",
  "traveler_profiles",
  "trip_inquiries",
  "messages",
  "webhook_events",
  "packages",
  "supplier_rates",
  "supplier_rfqs",
  "supplier_quotes",
  "quotes",
  "message_templates",
  "agent_memories",
  "agency_playbooks",
  "tasks",
  "supplier_portal_vault",
  "inquiry_status_audit_logs",
  "vault_audit_logs",
  "ai_usage_logs",
] as const;

function makeUnitVector(hotIndex: number, secondaryIndex?: number): number[] {
  const vec = Array<number>(768).fill(0);
  vec[hotIndex] = 1;
  if (secondaryIndex !== undefined) {
    vec[secondaryIndex] = 0.25;
  }
  const norm = Math.sqrt(vec.reduce((acc, value) => acc + value * value, 0));
  return vec.map((value) => value / norm);
}

describe("@travel-os/db schema, pgvector, and pg-boss integration", () => {
  let db: DbClient;
  let closeDirect: () => Promise<void>;

  beforeAll(async () => {
    const conn = createDirectDb(TEST_DB_URL);
    db = conn.db;
    closeDirect = conn.close;
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  });

  afterAll(async () => {
    await db.delete(quotes);
    await db.delete(supplierRfqs);
    await db.delete(tripInquiries);
    await db.delete(agentMemories);
    await db.delete(travelers);
    await closeDirect();
  });

  it("applies migrations idempotently and exposes all 18 tables", async () => {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

    const rows = await db.execute<{ table_name: string }>(sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    const actual = rows.map((row) => row.table_name);
    for (const expectedTable of EXPECTED_TABLES) {
      expect(actual).toContain(expectedTable);
    }
    expect(actual.length).toBeGreaterThanOrEqual(EXPECTED_TABLES.length);
  });

  it("supports pooled client queries with prepare: false compatibility", async () => {
    const pooled = createPooledDb(TEST_DB_URL);
    try {
      const result = await pooled.db.execute<{ ok: number }>(
        sql`SELECT 1 AS ok`,
      );
      expect(result[0]?.ok).toBe(1);
    } finally {
      await pooled.close();
    }
  });

  it("enforces partial unique index on travelers.phone_e164", async () => {
    const insertedNulls = await db
      .insert(travelers)
      .values([
        {
          channel: "telegram",
          channelUserId: "tg-null-1",
          displayName: "Null Phone One",
          phoneE164: null,
        },
        {
          channel: "telegram",
          channelUserId: "tg-null-2",
          displayName: "Null Phone Two",
          phoneE164: null,
        },
      ])
      .returning({ id: travelers.id });

    expect(insertedNulls).toHaveLength(2);

    await db.insert(travelers).values({
      channel: "whatsapp",
      channelUserId: "wa-phone-1",
      displayName: "Phone Owner One",
      phoneE164: "+919876543210",
    });

    await expect(
      db.insert(travelers).values({
        channel: "telegram",
        channelUserId: "tg-phone-dup",
        displayName: "Phone Owner Dup",
        phoneE164: "+919876543210",
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(travelers).values({
        channel: "telegram",
        channelUserId: "tg-null-1",
        displayName: "Channel User Dup",
        phoneE164: null,
      }),
    ).rejects.toThrow();
  });

  it("performs cosineDistance recall filtered by embedding_model on vector(768) HNSW index", async () => {
    const queryVec = makeUnitVector(0);
    const closeOpenRouter = makeUnitVector(0, 1);
    const farOpenRouter = makeUnitVector(2);
    const vertexExact = makeUnitVector(0);

    await db.insert(agentMemories).values([
      {
        scope: "ops",
        memoryType: "supplier_lesson",
        content: "Close OpenRouter memory",
        embedding: closeOpenRouter,
        embeddingModel: "openrouter/test-768",
      },
      {
        scope: "ops",
        memoryType: "supplier_lesson",
        content: "Far OpenRouter memory",
        embedding: farOpenRouter,
        embeddingModel: "openrouter/test-768",
      },
      {
        scope: "ops",
        memoryType: "supplier_lesson",
        content: "Exact Vertex memory",
        embedding: vertexExact,
        embeddingModel: "vertex/gemini-embedding-001",
      },
    ]);

    const distance = cosineDistance(agentMemories.embedding, queryVec);
    const rows = await db
      .select({
        content: agentMemories.content,
        embeddingModel: agentMemories.embeddingModel,
        distance,
      })
      .from(agentMemories)
      .where(eq(agentMemories.embeddingModel, "openrouter/test-768"))
      .orderBy(asc(distance));

    expect(rows).toHaveLength(2);
    expect(rows[0]?.content).toBe("Close OpenRouter memory");
    expect(rows[0]?.embeddingModel).toBe("openrouter/test-768");
    expect(rows[1]?.content).toBe("Far OpenRouter memory");
  });

  it("bootstraps pg-boss queues, sends, fetches, and stops cleanly", async () => {
    const errors: Error[] = [];
    const boss = await createJobQueue(TEST_DB_URL, {
      onError: (err) => errors.push(err),
    });
    try {
      const synthetic = new Error("synthetic pg-boss error");
      boss.emit("error", synthetic);
      expect(errors).toEqual([synthetic]);

      const jobId = await boss.send(QUEUE_NAMES.sourcingResearch, {
        inquiryId: "test-1",
      });
      expect(jobId).toBeTruthy();

      const jobs = await boss.fetch<{ inquiryId: string }>(
        QUEUE_NAMES.sourcingResearch,
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.data.inquiryId).toBe("test-1");
      if (jobs[0]) {
        await boss.complete(QUEUE_NAMES.sourcingResearch, jobs[0].id);
      }
    } finally {
      await boss.stop({ graceful: false });
    }
  });

  it("stops pg-boss if createQueue fails after start()", async () => {
    const initError = new Error("createQueue boom");
    const createQueueSpy = vi
      .spyOn(PgBoss.prototype, "createQueue")
      .mockRejectedValueOnce(initError);
    const stopSpy = vi.spyOn(PgBoss.prototype, "stop");

    try {
      await expect(createJobQueue(TEST_DB_URL)).rejects.toThrow(initError);
      expect(stopSpy).toHaveBeenCalledWith({ graceful: false });
    } finally {
      createQueueSpy.mockRestore();
      stopSpy.mockRestore();
    }
  });

  it("enforces quotes(inquiry_id, version) uniqueness and circular FK constraints", async () => {
    const getPgErrorCode = (error: unknown): string | undefined => {
      if (typeof error !== "object" || error === null) {
        return undefined;
      }
      if ("code" in error && typeof error.code === "string") {
        return error.code;
      }
      if (
        "cause" in error &&
        typeof error.cause === "object" &&
        error.cause !== null &&
        "code" in error.cause &&
        typeof error.cause.code === "string"
      ) {
        return error.cause.code;
      }
      return undefined;
    };

    const expectPgCode = async (
      action: Promise<unknown>,
      expectedCode: string,
    ): Promise<void> => {
      try {
        await action;
        expect.unreachable(`Expected PostgreSQL error code ${expectedCode}`);
      } catch (error) {
        expect(getPgErrorCode(error)).toBe(expectedCode);
      }
    };

    const [traveler] = await db
      .insert(travelers)
      .values({
        channel: "telegram",
        channelUserId: "tg-constraints-1",
        displayName: "Constraint Check",
      })
      .returning({ id: travelers.id });
    if (!traveler) {
      throw new Error("Failed to insert traveler fixture");
    }

    const [inquiry] = await db
      .insert(tripInquiries)
      .values({
        travelerId: traveler.id,
        source: "telegram_test",
      })
      .returning({ id: tripInquiries.id });
    if (!inquiry) {
      throw new Error("Failed to insert inquiry fixture");
    }

    const missingUuid = "00000000-0000-4000-8000-000000000001";
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await db.insert(quotes).values({
      inquiryId: inquiry.id,
      version: 1,
      origin: "catalog",
      netTotalInr: 10000,
      sellTotalInr: 12000,
      taxInr: 600,
      depositRequiredInr: 3600,
      profitInr: 2000,
      marginPct: 16.67,
      expiresAt,
    });

    await expectPgCode(
      db.insert(quotes).values({
        inquiryId: inquiry.id,
        version: 1,
        origin: "custom",
        netTotalInr: 11000,
        sellTotalInr: 13000,
        taxInr: 650,
        depositRequiredInr: 3900,
        profitInr: 2000,
        marginPct: 15.38,
        expiresAt,
      }),
      "23505",
    );

    await expectPgCode(
      db.insert(supplierRfqs).values({
        rfqCode: "RFQ-BAD-FK",
        inquiryId: inquiry.id,
        supplierName: "Acme DMC",
        channel: "whatsapp",
        contactHandle: "+919000000000",
        requestSummary: "Bad parsedQuoteId FK test",
        reminderDueAt: expiresAt,
        parsedQuoteId: missingUuid,
      }),
      "23503",
    );

    await expectPgCode(
      db
        .update(tripInquiries)
        .set({ lastConsolidatedMsgId: missingUuid })
        .where(eq(tripInquiries.id, inquiry.id)),
      "23503",
    );
  });
});
