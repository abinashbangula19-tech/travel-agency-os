import { asc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDirectDb,
  inquiryStatusAuditLogs,
  messages,
  quotes,
  supplierRfqs,
  tasks,
  travelerProfiles,
  travelers,
  tripInquiries,
  webhookEvents,
  type DbClient,
} from "@travel-os/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  InquiryNotFoundError,
  TripDraftSchema,
  ingestInboundMessage,
  isTripDraftQualified,
  setInquiryBotPaused,
  transitionInquiryStatus,
} from "../src/index.js";

const TEST_DB_URL =
  process.env.TEST_DATABASE_DIRECT_URL ??
  "postgresql://travelos:travelos_test@127.0.0.1:5439/travelos_test";

const MIGRATIONS_FOLDER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../db/drizzle",
);

async function cleanDatabase(db: DbClient): Promise<void> {
  await db.delete(inquiryStatusAuditLogs);
  await db.delete(messages);
  await db.delete(tasks);
  await db.delete(supplierRfqs);
  await db.delete(quotes);
  await db.delete(tripInquiries);
  await db.delete(travelerProfiles);
  await db.delete(travelers);
  await db.delete(webhookEvents);
}

describe("isTripDraftQualified & TripDraftSchema", () => {
  it("qualifies drafts with non-empty destination, groupSize >= 1, and dates or positive budgetMaxInr", () => {
    expect(
      isTripDraftQualified({
        destination: "Goa",
        groupSize: 4,
        approxDates: "May 2027",
      }),
    ).toBe(true);

    expect(
      isTripDraftQualified({
        destination: "Manali",
        groupSize: 2,
        budgetMaxInr: 35000,
      }),
    ).toBe(true);

    expect(isTripDraftQualified({ destination: "   ", groupSize: 4, approxDates: "May 2027" })).toBe(false);
    expect(isTripDraftQualified({ destination: "Goa", groupSize: 0, approxDates: "May 2027" })).toBe(false);
    expect(isTripDraftQualified({ destination: "Goa", approxDates: "May 2027" })).toBe(false);
    expect(isTripDraftQualified({ destination: "Goa", groupSize: 4 })).toBe(false);
    expect(
      isTripDraftQualified({
        destination: "Goa",
        groupSize: 4,
        approxDates: "   ",
        budgetMaxInr: 0,
      }),
    ).toBe(false);
  });

  it("validates TripDraft payloads with Zod", () => {
    const parsed = TripDraftSchema.parse({
      destination: "Kerala",
      approxDates: "Dec 2026",
      durationDays: 5,
      groupSize: 4,
      budgetMinInr: 40000,
      budgetMaxInr: 60000,
      pace: "relaxed",
      dietary: "veg",
      notes: "Senior-friendly hotels",
    });
    expect(parsed.destination).toBe("Kerala");
    expect(() => TripDraftSchema.parse({ groupSize: 0 })).toThrow(ZodError);
    expect(() => TripDraftSchema.parse({ budgetMaxInr: -100 })).toThrow(ZodError);
  });
});

describe("transitionInquiryStatus & setInquiryBotPaused integration", () => {
  let db: DbClient;
  let closeDirect: () => Promise<void>;

  beforeAll(async () => {
    const conn = createDirectDb(TEST_DB_URL);
    db = conn.db;
    closeDirect = conn.close;
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  });

  beforeEach(async () => {
    await cleanDatabase(db);
  });

  afterAll(async () => {
    await cleanDatabase(db);
    await closeDirect();
  });

  async function seedInquiry(): Promise<string> {
    const res = await ingestInboundMessage(db, {
      idempotency_key: "seed-evt-1",
      channel: "telegram",
      channel_user_id: "tg-status-user",
      message_id: "msg-status-1",
      text: "Hi",
      occurred_at: "2026-12-26T08:00:00Z",
    });
    if (res.deduplicated) {
      throw new Error("Expected seeded event not to be deduplicated");
    }
    return res.inquiryId;
  }

  it("updates status and writes matching inquiry_status_audit_logs rows atomically", async () => {
    const inquiryId = await seedInquiry();

    const step1 = await transitionInquiryStatus(db, {
      inquiryId,
      toStatus: "qualifying",
      actor: "customer_agent",
      reason: "Customer replied with destination",
    });
    expect(step1.inquiryId).toBe(inquiryId);
    expect(step1.fromStatus).toBe("new");
    expect(step1.toStatus).toBe("qualifying");

    const step2 = await transitionInquiryStatus(db, {
      inquiryId,
      toStatus: "qualified",
      actor: "customer_agent",
      reason: "All qualification fields complete",
    });
    expect(step2.fromStatus).toBe("qualifying");
    expect(step2.toStatus).toBe("qualified");

    const [inquiry] = await db
      .select()
      .from(tripInquiries)
      .where(eq(tripInquiries.id, inquiryId));
    expect(inquiry?.status).toBe("qualified");

    const auditRows = await db
      .select()
      .from(inquiryStatusAuditLogs)
      .where(eq(inquiryStatusAuditLogs.inquiryId, inquiryId))
      .orderBy(asc(inquiryStatusAuditLogs.createdAt), asc(inquiryStatusAuditLogs.id));

    expect(auditRows).toHaveLength(2);
    expect(auditRows[0]?.id).toBe(step1.auditLogId);
    expect(auditRows[0]?.fromStatus).toBe("new");
    expect(auditRows[0]?.toStatus).toBe("qualifying");
    expect(auditRows[0]?.actor).toBe("customer_agent");
    expect(auditRows[1]?.id).toBe(step2.auditLogId);
    expect(auditRows[1]?.fromStatus).toBe("qualifying");
    expect(auditRows[1]?.toStatus).toBe("qualified");
  });

  it("serializes concurrent status transitions via FOR UPDATE", async () => {
    const inquiryId = await seedInquiry();

    const [a, b] = await Promise.all([
      transitionInquiryStatus(db, {
        inquiryId,
        toStatus: "qualifying",
        actor: "agent_a",
        reason: "Concurrent transition A",
      }),
      transitionInquiryStatus(db, {
        inquiryId,
        toStatus: "qualified",
        actor: "agent_b",
        reason: "Concurrent transition B",
      }),
    ]);

    const ordered = [a, b].sort((x, y) =>
      x.fromStatus === "new" ? -1 : y.fromStatus === "new" ? 1 : 0,
    );
    expect(ordered[0]?.fromStatus).toBe("new");
    expect(ordered[1]?.fromStatus).toBe(ordered[0]?.toStatus);

    const [finalRow] = await db
      .select()
      .from(tripInquiries)
      .where(eq(tripInquiries.id, inquiryId));
    expect(finalRow?.status).toBe(ordered[1]?.toStatus);

    const auditRows = await db.select().from(inquiryStatusAuditLogs);
    expect(auditRows).toHaveLength(2);
  });

  it("throws InquiryNotFoundError for unknown inquiryId and ZodError for invalid UUID without writing audit logs", async () => {
    await expect(
      transitionInquiryStatus(db, {
        inquiryId: "00000000-0000-0000-0000-000000000000",
        toStatus: "qualified",
        actor: "owner",
        reason: "Should fail",
      }),
    ).rejects.toThrow(InquiryNotFoundError);

    await expect(
      transitionInquiryStatus(db, {
        inquiryId: "not-a-uuid",
        toStatus: "qualified",
        actor: "owner",
        reason: "Invalid UUID",
      }),
    ).rejects.toThrow(ZodError);

    const auditRows = await db.select().from(inquiryStatusAuditLogs);
    expect(auditRows).toHaveLength(0);
  });

  it("returns shouldConsolidateMemory true only on true -> false botPaused transitions", async () => {
    const inquiryId = await seedInquiry();

    const stayFalse = await setInquiryBotPaused(db, {
      inquiryId,
      paused: false,
      actor: "owner",
      reason: "Already active",
    });
    expect(stayFalse).toEqual({
      inquiryId,
      botPaused: false,
      shouldConsolidateMemory: false,
    });

    const pause = await setInquiryBotPaused(db, {
      inquiryId,
      paused: true,
      actor: "owner",
      reason: "Human takeover",
    });
    expect(pause).toEqual({
      inquiryId,
      botPaused: true,
      shouldConsolidateMemory: false,
    });

    const stayPaused = await setInquiryBotPaused(db, {
      inquiryId,
      paused: true,
      actor: "owner",
      reason: "Still paused",
    });
    expect(stayPaused).toEqual({
      inquiryId,
      botPaused: true,
      shouldConsolidateMemory: false,
    });

    const resume = await setInquiryBotPaused(db, {
      inquiryId,
      paused: false,
      actor: "owner",
      reason: "Hand back to bot",
    });
    expect(resume).toEqual({
      inquiryId,
      botPaused: false,
      shouldConsolidateMemory: true,
    });

    const [row] = await db
      .select()
      .from(tripInquiries)
      .where(eq(tripInquiries.id, inquiryId));
    expect(row?.botPaused).toBe(false);

    await expect(
      setInquiryBotPaused(db, {
        inquiryId: "00000000-0000-0000-0000-000000000000",
        paused: false,
        actor: "owner",
        reason: "Missing",
      }),
    ).rejects.toThrow(InquiryNotFoundError);

    await expect(
      setInquiryBotPaused(db, {
        inquiryId: "invalid-uuid",
        paused: true,
        actor: "owner",
        reason: "Bad id",
      }),
    ).rejects.toThrow(ZodError);
  });
});
