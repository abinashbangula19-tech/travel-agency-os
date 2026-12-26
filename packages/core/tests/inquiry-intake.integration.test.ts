import { eq } from "drizzle-orm";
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
import {
  ingestInboundMessage,
  normalizePhoneE164,
  transitionInquiryStatus,
  type InboundMessageEvent,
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

function makeEvent(
  overrides: Partial<InboundMessageEvent> = {},
): InboundMessageEvent {
  return {
    idempotency_key: "evt-1",
    channel: "telegram",
    channel_user_id: "tg-user-101",
    display_name: "Aarav Sharma",
    message_id: "tg-msg-1",
    text: "/start ad_goa_students_may",
    referral: {
      source: "telegram_test",
      campaign_tag: "ad_goa_students_may",
    },
    occurred_at: "2026-12-26T08:00:00+05:30",
    ...overrides,
  };
}

describe("normalizePhoneE164", () => {
  it("normalizes Indian local, trunk-0, 91-prefixed, and spaced/dashed numbers", () => {
    expect(normalizePhoneE164("+91 98765-43210")).toBe("+919876543210");
    expect(normalizePhoneE164("98765 43210")).toBe("+919876543210");
    expect(normalizePhoneE164("098765-43210")).toBe("+919876543210");
    expect(normalizePhoneE164("(0) 98765.43210")).toBe("+919876543210");
    expect(normalizePhoneE164("91 98765 43210")).toBe("+919876543210");
    expect(normalizePhoneE164("919876543210")).toBe("+919876543210");
    expect(normalizePhoneE164("0091 98765 43210")).toBe("+919876543210");
    // A 10-digit Indian mobile starting with 91 must still receive +91 prefix.
    expect(normalizePhoneE164("9167890123")).toBe("+919167890123");
  });

  it("supports custom defaultCountryCode and international numbers", () => {
    expect(normalizePhoneE164("+1 (415) 555-0199")).toBe("+14155550199");
    expect(normalizePhoneE164("415-555-0199", "+1")).toBe("+14155550199");
    expect(normalizePhoneE164("14155550199", "+1")).toBe("+14155550199");
  });

  it("rejects numbers shorter than 8 digits, longer than 15 digits, or malformed", () => {
    expect(normalizePhoneE164("1234567")).toBeNull();
    expect(normalizePhoneE164("+1234567")).toBeNull();
    expect(normalizePhoneE164("01234567")).toBeNull();
    expect(normalizePhoneE164("+1234567890123456")).toBeNull();
    expect(normalizePhoneE164("1234567890123456")).toBeNull();
    expect(normalizePhoneE164("99999999999999")).toBeNull();
    expect(normalizePhoneE164("+012345678")).toBeNull();
    expect(normalizePhoneE164("abc")).toBeNull();
    expect(normalizePhoneE164("")).toBeNull();
    expect(normalizePhoneE164("   ")).toBeNull();
    expect(normalizePhoneE164("+91 98765+43210")).toBeNull();
  });
});

describe("ingestInboundMessage integration", () => {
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

  it("creates 1 row each across webhook_events, travelers, traveler_profiles, trip_inquiries, and messages on initial /start", async () => {
    const event = makeEvent();
    const result = await ingestInboundMessage(db, event);

    expect(result.deduplicated).toBe(false);
    if (result.deduplicated) return;

    expect(result.isNewInquiry).toBe(true);
    expect(result.botPaused).toBe(false);
    expect(result.createdReviewTasks).toEqual([]);

    const [eventRows, travelerRows, profileRows, inquiryRows, messageRows, taskRows] =
      await Promise.all([
        db.select().from(webhookEvents),
        db.select().from(travelers),
        db.select().from(travelerProfiles),
        db.select().from(tripInquiries),
        db.select().from(messages),
        db.select().from(tasks),
      ]);

    expect(eventRows).toHaveLength(1);
    expect(eventRows[0]?.id).toBe(result.webhookEventId);
    expect(eventRows[0]?.provider).toBe("n8n_inbound");
    expect(eventRows[0]?.status).toBe("processed");
    expect(eventRows[0]?.processedAt).toBeInstanceOf(Date);
    expect(eventRows[0]?.payloadHash).toMatch(/^[0-9a-f]{64}$/);

    expect(travelerRows).toHaveLength(1);
    expect(travelerRows[0]?.id).toBe(result.travelerId);
    expect(travelerRows[0]?.channel).toBe("telegram");
    expect(travelerRows[0]?.channelUserId).toBe("tg-user-101");
    expect(travelerRows[0]?.displayName).toBe("Aarav Sharma");

    expect(profileRows).toHaveLength(1);
    expect(profileRows[0]?.travelerId).toBe(result.travelerId);

    expect(inquiryRows).toHaveLength(1);
    expect(inquiryRows[0]?.id).toBe(result.inquiryId);
    expect(inquiryRows[0]?.source).toBe("telegram_test");
    expect(inquiryRows[0]?.campaignTag).toBe("ad_goa_students_may");
    expect(inquiryRows[0]?.status).toBe("new");
    expect(inquiryRows[0]?.lastInboundAt?.toISOString()).toBe(
      new Date(event.occurred_at).toISOString(),
    );

    expect(messageRows).toHaveLength(1);
    expect(messageRows[0]?.id).toBe(result.messageId);
    expect(messageRows[0]?.direction).toBe("in");
    expect(messageRows[0]?.senderRole).toBe("customer");
    expect(messageRows[0]?.externalMessageId).toBe("tg-msg-1");
    expect(messageRows[0]?.text).toBe("/start ad_goa_students_may");

    expect(taskRows).toHaveLength(0);
  });

  it("deduplicates sequential and concurrent replays via idempotency_key", async () => {
    const event = makeEvent({ idempotency_key: "evt-replay-seq" });
    const first = await ingestInboundMessage(db, event);
    const second = await ingestInboundMessage(db, event);

    expect(first.deduplicated).toBe(false);
    expect(second).toEqual({
      deduplicated: true,
      webhookEventId: first.webhookEventId,
    });

    const concurrentEvent = makeEvent({
      idempotency_key: "evt-replay-concurrent",
      channel_user_id: "tg-user-202",
      message_id: "tg-msg-202",
    });
    const concurrentResults = await Promise.all([
      ingestInboundMessage(db, concurrentEvent),
      ingestInboundMessage(db, concurrentEvent),
    ]);

    const fresh = concurrentResults.filter((r) => !r.deduplicated);
    const dupes = concurrentResults.filter((r) => r.deduplicated);
    expect(fresh).toHaveLength(1);
    expect(dupes).toHaveLength(1);
    expect(dupes[0]?.webhookEventId).toBe(fresh[0]?.webhookEventId);

    const [eventRows, travelerRows, inquiryRows, messageRows] =
      await Promise.all([
        db.select().from(webhookEvents),
        db.select().from(travelers),
        db.select().from(tripInquiries),
        db.select().from(messages),
      ]);

    expect(eventRows).toHaveLength(2);
    expect(travelerRows).toHaveLength(2);
    expect(inquiryRows).toHaveLength(2);
    expect(messageRows).toHaveLength(2);
  });

  it("produces identical SHA-256 payloadHash regardless of key order", async () => {
    const e1: InboundMessageEvent = {
      idempotency_key: "evt-hash-1",
      channel: "telegram",
      channel_user_id: "tg-hash-1",
      message_id: "msg-hash-1",
      text: "hi",
      occurred_at: "2026-12-26T08:00:00Z",
    };
    const e2: InboundMessageEvent = {
      occurred_at: "2026-12-26T08:00:00Z",
      text: "hi",
      message_id: "msg-hash-1",
      channel_user_id: "tg-hash-1",
      channel: "telegram",
      idempotency_key: "evt-hash-1",
    };

    const first = await ingestInboundMessage(db, e1);
    await cleanDatabase(db);
    const second = await ingestInboundMessage(db, e2);
    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(false);

    const e1HashRow = await db
      .select({ payloadHash: webhookEvents.payloadHash })
      .from(webhookEvents)
      .where(eq(webhookEvents.id, second.webhookEventId));

    // Re-ingest e1 under same DB after cleaning and compare hash explicitly.
    await cleanDatabase(db);
    const reFirst = await ingestInboundMessage(db, e1);
    const reFirstHashRow = await db
      .select({ payloadHash: webhookEvents.payloadHash })
      .from(webhookEvents)
      .where(eq(webhookEvents.id, reFirst.webhookEventId));

    expect(e1HashRow[0]?.payloadHash).toBe(reFirstHashRow[0]?.payloadHash);
  });

  it("attaches regular follow-up and identical-referral messages to the open inquiry", async () => {
    const first = await ingestInboundMessage(db, makeEvent());
    expect(first.deduplicated).toBe(false);
    if (first.deduplicated) return;

    const followUp = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-2",
        message_id: "tg-msg-2",
        text: "We are 5 friends going in May",
        referral: undefined,
        occurred_at: "2026-12-26T09:00:00+05:30",
      }),
    );

    expect(followUp.deduplicated).toBe(false);
    if (followUp.deduplicated) return;
    expect(followUp.isNewInquiry).toBe(false);
    expect(followUp.inquiryId).toBe(first.inquiryId);
    expect(followUp.travelerId).toBe(first.travelerId);

    const sameRef = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-3",
        message_id: "tg-msg-3",
        text: "Same campaign again",
        referral: {
          source: "telegram_test",
          campaign_tag: "ad_goa_students_may",
        },
        occurred_at: "2026-12-26T10:00:00+05:30",
      }),
    );
    expect(sameRef.deduplicated).toBe(false);
    if (sameRef.deduplicated) return;
    expect(sameRef.isNewInquiry).toBe(false);
    expect(sameRef.inquiryId).toBe(first.inquiryId);

    const inquiryRows = await db.select().from(tripInquiries);
    const messageRows = await db.select().from(messages);
    expect(inquiryRows).toHaveLength(1);
    expect(inquiryRows[0]?.lastInboundAt?.toISOString()).toBe(
      new Date("2026-12-26T10:00:00+05:30").toISOString(),
    );
    expect(messageRows).toHaveLength(3);
  });

  it("creates a new trip_inquiries row on a new campaign_tag or new ad_id without altering the prior inquiry", async () => {
    const first = await ingestInboundMessage(db, makeEvent());
    expect(first.deduplicated).toBe(false);
    if (first.deduplicated) return;

    const newCampaign = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-new-campaign",
        message_id: "tg-msg-camp-2",
        text: "/start ad_kerala_family_diwali",
        referral: {
          source: "telegram_test",
          campaign_tag: "ad_kerala_family_diwali",
        },
        occurred_at: "2026-12-26T11:00:00+05:30",
      }),
    );
    expect(newCampaign.deduplicated).toBe(false);
    if (newCampaign.deduplicated) return;
    expect(newCampaign.isNewInquiry).toBe(true);
    expect(newCampaign.inquiryId).not.toBe(first.inquiryId);

    const newAd = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-new-ad",
        message_id: "tg-msg-ad-3",
        text: "Saw your reel ad",
        referral: {
          source: "meta_ads",
          ad_id: "meta-ad-999",
          ctwa_clid: "ctwa-123",
          campaign_tag: "ad_kerala_family_diwali",
        },
        occurred_at: "2026-12-26T12:00:00+05:30",
      }),
    );
    expect(newAd.deduplicated).toBe(false);
    if (newAd.deduplicated) return;
    expect(newAd.isNewInquiry).toBe(true);
    expect(newAd.inquiryId).not.toBe(newCampaign.inquiryId);

    const [origRow] = await db
      .select()
      .from(tripInquiries)
      .where(eq(tripInquiries.id, first.inquiryId));
    expect(origRow?.status).toBe("new");
    expect(origRow?.campaignTag).toBe("ad_goa_students_may");

    const [campaignRow] = await db
      .select()
      .from(tripInquiries)
      .where(eq(tripInquiries.id, newCampaign.inquiryId));
    expect(campaignRow?.status).toBe("new");
    expect(campaignRow?.campaignTag).toBe("ad_kerala_family_diwali");
    expect(campaignRow?.adId).toBeNull();

    const allInquiries = await db.select().from(tripInquiries);
    expect(allInquiries).toHaveLength(3);
  });

  it("creates a new trip_inquiries row when a returning traveler messages after their prior inquiry is won", async () => {
    const first = await ingestInboundMessage(db, makeEvent());
    expect(first.deduplicated).toBe(false);
    if (first.deduplicated) return;

    await transitionInquiryStatus(db, {
      inquiryId: first.inquiryId,
      toStatus: "won",
      actor: "owner",
      reason: "Deposit confirmed",
    });

    const afterWon = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-after-won",
        message_id: "tg-msg-after-won",
        text: "Planning another trip next summer!",
        referral: undefined,
        occurred_at: "2026-12-26T13:00:00+05:30",
      }),
    );
    expect(afterWon.deduplicated).toBe(false);
    if (afterWon.deduplicated) return;
    expect(afterWon.isNewInquiry).toBe(true);
    expect(afterWon.inquiryId).not.toBe(first.inquiryId);
    expect(afterWon.travelerId).toBe(first.travelerId);

    const [wonRow] = await db
      .select()
      .from(tripInquiries)
      .where(eq(tripInquiries.id, first.inquiryId));
    expect(wonRow?.status).toBe("won");
    expect(wonRow?.campaignTag).toBe("ad_goa_students_may");

    const allInquiries = await db.select().from(tripInquiries);
    expect(allInquiries).toHaveLength(2);
  });

  it("creates media_review tasks for image/document attachments and not for audio", async () => {
    const imgResult = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-img",
        message_id: "tg-msg-img",
        text: "Here is my itinerary screenshot",
        media: {
          type: "image",
          storage_ref_or_file_id: "private/uploads/img-1.jpg",
          mime: "image/jpeg",
        },
      }),
    );
    expect(imgResult.deduplicated).toBe(false);
    if (imgResult.deduplicated) return;
    expect(imgResult.createdReviewTasks).toEqual(["media_review"]);

    const docResult = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-doc",
        message_id: "tg-msg-doc",
        text: "Flight ticket PDF",
        media: {
          type: "document",
          storage_ref_or_file_id: "private/uploads/doc-1.pdf",
          mime: "application/pdf",
        },
      }),
    );
    expect(docResult.deduplicated).toBe(false);
    if (docResult.deduplicated) return;
    expect(docResult.createdReviewTasks).toEqual(["media_review"]);

    const audioResult = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-audio",
        message_id: "tg-msg-audio",
        text: "",
        media: {
          type: "audio",
          storage_ref_or_file_id: "private/uploads/voice-1.ogg",
          mime: "audio/ogg",
        },
      }),
    );
    expect(audioResult.deduplicated).toBe(false);
    if (audioResult.deduplicated) return;
    expect(audioResult.createdReviewTasks).toEqual([]);

    const taskRows = await db.select().from(tasks);
    expect(taskRows).toHaveLength(2);
    expect(taskRows.every((t) => t.kind === "media_review")).toBe(true);
    expect(taskRows.every((t) => t.ownerType === "human")).toBe(true);
    expect(taskRows.every((t) => t.inquiryId === imgResult.inquiryId)).toBe(true);
  });

  it("handles duplicate phone_e164 across distinct travelers without throwing or merging", async () => {
    const first = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-phone-1",
        channel_user_id: "tg-phone-a",
        message_id: "msg-phone-a",
        phone_e164: "098765-43210",
      }),
    );
    expect(first.deduplicated).toBe(false);
    if (first.deduplicated) return;
    expect(first.createdReviewTasks).toEqual([]);

    const second = await ingestInboundMessage(
      db,
      makeEvent({
        idempotency_key: "evt-phone-2",
        channel_user_id: "tg-phone-b",
        message_id: "msg-phone-b",
        phone_e164: "+91 98765 43210",
      }),
    );
    expect(second.deduplicated).toBe(false);
    if (second.deduplicated) return;
    expect(second.travelerId).not.toBe(first.travelerId);
    expect(second.createdReviewTasks).toEqual(["human_action"]);

    const [travelerA] = await db
      .select()
      .from(travelers)
      .where(eq(travelers.id, first.travelerId));
    const [travelerB] = await db
      .select()
      .from(travelers)
      .where(eq(travelers.id, second.travelerId));

    expect(travelerA?.phoneE164).toBe("+919876543210");
    expect(travelerB?.phoneE164).toBeNull();

    const taskRows = await db.select().from(tasks);
    expect(taskRows).toHaveLength(1);
    expect(taskRows[0]?.kind).toBe("human_action");
    expect(taskRows[0]?.ownerType).toBe("human");
    expect(taskRows[0]?.travelerId).toBe(second.travelerId);
    expect(taskRows[0]?.inquiryId).toBe(second.inquiryId);
    expect(taskRows[0]?.title.toLowerCase()).toContain("duplicate phone");
  });

  it("serializes concurrent duplicate phone_e164 claims across distinct travelers", async () => {
    const results = await Promise.all([
      ingestInboundMessage(
        db,
        makeEvent({
          idempotency_key: "evt-cphone-1",
          channel_user_id: "tg-cphone-a",
          message_id: "msg-cphone-a",
          phone_e164: "9876500001",
        }),
      ),
      ingestInboundMessage(
        db,
        makeEvent({
          idempotency_key: "evt-cphone-2",
          channel_user_id: "tg-cphone-b",
          message_id: "msg-cphone-b",
          phone_e164: "+91 98765 00001",
        }),
      ),
    ]);

    expect(results.every((r) => !r.deduplicated)).toBe(true);
    const allTravelers = await db.select().from(travelers);
    const withPhone = allTravelers.filter((t) => t.phoneE164 === "+919876500001");
    const withoutPhone = allTravelers.filter((t) => t.phoneE164 === null);
    expect(withPhone).toHaveLength(1);
    expect(withoutPhone).toHaveLength(1);

    const taskRows = await db.select().from(tasks);
    expect(taskRows).toHaveLength(1);
    expect(taskRows[0]?.kind).toBe("human_action");
  });

  it("serializes concurrent distinct messages for the same brand-new traveler into one open inquiry without clobbering phoneE164", async () => {
    const results = await Promise.all([
      ingestInboundMessage(
        db,
        makeEvent({
          idempotency_key: "evt-same-trav-1",
          channel_user_id: "tg-race-user",
          message_id: "msg-race-1",
          phone_e164: "9876511111",
          text: "First simultaneous message",
          referral: undefined,
          occurred_at: "2026-12-26T14:00:00Z",
        }),
      ),
      ingestInboundMessage(
        db,
        makeEvent({
          idempotency_key: "evt-same-trav-2",
          channel_user_id: "tg-race-user",
          message_id: "msg-race-2",
          phone_e164: "9876522222",
          text: "Second simultaneous message",
          referral: undefined,
          occurred_at: "2026-12-26T14:00:01Z",
        }),
      ),
    ]);

    expect(results.every((r) => !r.deduplicated)).toBe(true);
    const nonDeduped = results.filter((r) => !r.deduplicated);
    expect(nonDeduped).toHaveLength(2);

    const newFlags = nonDeduped.map((r) => r.isNewInquiry).sort();
    expect(newFlags).toEqual([false, true]);
    expect(nonDeduped[0]?.travelerId).toBe(nonDeduped[1]?.travelerId);
    expect(nonDeduped[0]?.inquiryId).toBe(nonDeduped[1]?.inquiryId);

    const [travelerRows, inquiryRows, messageRows] = await Promise.all([
      db.select().from(travelers),
      db.select().from(tripInquiries),
      db.select().from(messages),
    ]);

    expect(travelerRows).toHaveLength(1);
    expect(inquiryRows).toHaveLength(1);
    expect(messageRows).toHaveLength(2);
    expect(
      messageRows.every((m) => m.inquiryId === inquiryRows[0]?.id),
    ).toBe(true);
    expect(["+919876511111", "+919876522222"]).toContain(
      travelerRows[0]?.phoneE164,
    );
  });

  it("rejects invalid event payloads via Zod without touching the database", async () => {
    const invalid = {
      idempotency_key: "",
      channel: "telegram",
      channel_user_id: "tg-bad",
      message_id: "m-bad",
      text: "hi",
      occurred_at: "not-a-timestamp",
    } as unknown as InboundMessageEvent;

    await expect(ingestInboundMessage(db, invalid)).rejects.toThrow();

    const [eventRows, travelerRows] = await Promise.all([
      db.select().from(webhookEvents),
      db.select().from(travelers),
    ]);
    expect(eventRows).toHaveLength(0);
    expect(travelerRows).toHaveLength(0);
  });
});
