import {
  messages,
  tasks,
  travelerProfiles,
  travelers,
  tripInquiries,
  webhookEvents,
  type DbClient,
} from "@travel-os/db";
import { and, desc, eq, isNull, ne, notInArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import {
  InboundMessageEventSchema,
  type InboundMessageEvent,
} from "../contracts/webhooks.js";
import { normalizePhoneE164 } from "./phone.js";

type InquirySource =
  | "meta_ads"
  | "telegram_test"
  | "whatsapp"
  | "web"
  | "referral";

export type IngestInboundMessageResult =
  | { deduplicated: true; webhookEventId: string }
  | {
      deduplicated: false;
      webhookEventId: string;
      travelerId: string;
      inquiryId: string;
      messageId: string;
      isNewInquiry: boolean;
      botPaused: boolean;
      createdReviewTasks: string[];
    };

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

function hashCanonicalEvent(event: InboundMessageEvent): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(event));
  return createHash("sha256").update(canonicalJson, "utf8").digest("hex");
}

function resolveInquirySource(
  channel: InboundMessageEvent["channel"],
  referralSource: NonNullable<InboundMessageEvent["referral"]>["source"] | undefined,
): InquirySource {
  if (referralSource === "meta_ads") {
    return "meta_ads";
  }
  if (referralSource === "telegram_test") {
    return "telegram_test";
  }
  if (channel === "whatsapp") {
    return "whatsapp";
  }
  if (channel === "web") {
    return "web";
  }
  return "telegram_test";
}

export async function ingestInboundMessage(
  db: DbClient,
  event: InboundMessageEvent,
): Promise<IngestInboundMessageResult> {
  const parsed = InboundMessageEventSchema.parse(event);
  const payloadHash = hashCanonicalEvent(parsed);
  const occurredAt = new Date(parsed.occurred_at);

  return db.transaction(async (tx) => {
    // 1. Reserve idempotency key; conflicting concurrent calls block until commit
    //    and then observe the committed row via the follow-up SELECT.
    const insertedEvents = await tx
      .insert(webhookEvents)
      .values({
        idempotencyKey: parsed.idempotency_key,
        provider: "n8n_inbound",
        status: "received",
        payloadHash,
      })
      .onConflictDoNothing({ target: webhookEvents.idempotencyKey })
      .returning({ id: webhookEvents.id });

    const webhookEvent = insertedEvents[0];
    if (!webhookEvent) {
      const [existing] = await tx
        .select({ id: webhookEvents.id })
        .from(webhookEvents)
        .where(eq(webhookEvents.idempotencyKey, parsed.idempotency_key))
        .limit(1);
      if (!existing) {
        throw new Error(
          `Webhook event conflict for idempotency key "${parsed.idempotency_key}" but existing row was not found`,
        );
      }
      return { deduplicated: true as const, webhookEventId: existing.id };
    }

    // 2. Upsert traveler on (channel, channel_user_id) and ensure profile exists.
    await tx
      .insert(travelers)
      .values({
        channel: parsed.channel,
        channelUserId: parsed.channel_user_id,
        displayName: parsed.display_name ?? null,
      })
      .onConflictDoNothing({
        target: [travelers.channel, travelers.channelUserId],
      });

    // Lock the traveler row FOR UPDATE so concurrent distinct webhooks for the
    // same (channel, channel_user_id) serialize inquiry creation and phone writes.
    // Lock order is strictly traveler row -> Step 3 phone advisory lock (no other
    // traveler row is ever locked after the advisory lock), so it is deadlock-free.
    const [traveler] = await tx
      .select()
      .from(travelers)
      .where(
        and(
          eq(travelers.channel, parsed.channel),
          eq(travelers.channelUserId, parsed.channel_user_id),
        ),
      )
      .for("update");

    if (!traveler) {
      throw new Error("Failed to load or create traveler record");
    }

    await tx
      .insert(travelerProfiles)
      .values({ travelerId: traveler.id })
      .onConflictDoNothing({ target: travelerProfiles.travelerId });

    // 3. Attach normalized phone_e164 without silently merging duplicates.
    let duplicatePhoneMatch: { phone: string; ownerId: string } | null = null;
    if (parsed.phone_e164 && traveler.phoneE164 === null) {
      const normalizedPhone = normalizePhoneE164(parsed.phone_e164);
      if (normalizedPhone !== null) {
        // Serialize concurrent claims on the same phone across distinct travelers.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${normalizedPhone}, 0))`,
        );

        const [existingOwner] = await tx
          .select({ id: travelers.id })
          .from(travelers)
          .where(
            and(
              eq(travelers.phoneE164, normalizedPhone),
              ne(travelers.id, traveler.id),
            ),
          )
          .limit(1);

        if (existingOwner) {
          duplicatePhoneMatch = {
            phone: normalizedPhone,
            ownerId: existingOwner.id,
          };
        } else {
          await tx
            .update(travelers)
            .set({ phoneE164: normalizedPhone, updatedAt: new Date() })
            .where(
              and(eq(travelers.id, traveler.id), isNull(travelers.phoneE164)),
            );
        }
      }
    }

    // 4. Route to a new trip_inquiries row or reuse the latest open inquiry.
    const [openInquiry] = await tx
      .select()
      .from(tripInquiries)
      .where(
        and(
          eq(tripInquiries.travelerId, traveler.id),
          notInArray(tripInquiries.status, ["won", "lost"]),
        ),
      )
      .orderBy(desc(tripInquiries.createdAt), desc(tripInquiries.id))
      .limit(1);

    const incomingAdId = parsed.referral?.ad_id?.trim() || undefined;
    const incomingCampaignTag =
      parsed.referral?.campaign_tag?.trim() || undefined;
    const hasNewAdId =
      incomingAdId !== undefined && incomingAdId !== openInquiry?.adId;
    const hasNewCampaignTag =
      incomingCampaignTag !== undefined &&
      incomingCampaignTag !== openInquiry?.campaignTag;
    const isNewInquiry = !openInquiry || hasNewAdId || hasNewCampaignTag;

    let inquiry: { id: string; botPaused: boolean };
    if (isNewInquiry) {
      const [created] = await tx
        .insert(tripInquiries)
        .values({
          travelerId: traveler.id,
          source: resolveInquirySource(parsed.channel, parsed.referral?.source),
          status: "new",
          adId: incomingAdId ?? null,
          ctwaClid: parsed.referral?.ctwa_clid ?? null,
          campaignTag: incomingCampaignTag ?? null,
          lastInboundAt: occurredAt,
        })
        .returning({
          id: tripInquiries.id,
          botPaused: tripInquiries.botPaused,
        });
      if (!created) {
        throw new Error("Failed to create trip inquiry");
      }
      inquiry = created;
    } else {
      const [updated] = await tx
        .update(tripInquiries)
        .set({ lastInboundAt: occurredAt, updatedAt: new Date() })
        .where(eq(tripInquiries.id, openInquiry.id))
        .returning({
          id: tripInquiries.id,
          botPaused: tripInquiries.botPaused,
        });
      if (!updated) {
        throw new Error("Failed to update open trip inquiry");
      }
      inquiry = updated;
    }

    // 5. Persist inbound customer message.
    const mediaMeta = parsed.media
      ? {
          type: parsed.media.type,
          storage_ref_or_file_id: parsed.media.storage_ref_or_file_id,
          ...(parsed.media.mime !== undefined ? { mime: parsed.media.mime } : {}),
        }
      : null;

    const [message] = await tx
      .insert(messages)
      .values({
        inquiryId: inquiry.id,
        travelerId: traveler.id,
        direction: "in",
        senderRole: "customer",
        channel: parsed.channel,
        externalMessageId: parsed.message_id,
        text: parsed.text,
        mediaMeta,
        createdAt: occurredAt,
      })
      .returning({ id: messages.id });

    if (!message) {
      throw new Error("Failed to insert inbound message");
    }

    // 6. Queue deterministic human review tasks for phone collisions and media.
    const createdReviewTasks: string[] = [];
    if (duplicatePhoneMatch !== null) {
      await tx.insert(tasks).values({
        kind: "human_action",
        ownerType: "human",
        inquiryId: inquiry.id,
        travelerId: traveler.id,
        title: `Review duplicate phone match (${duplicatePhoneMatch.phone})`,
        description: `Traveler ${traveler.id} on ${parsed.channel} shared phone ${duplicatePhoneMatch.phone}, already assigned to traveler ${duplicatePhoneMatch.ownerId}. Phone was left unmerged pending manual review.`,
        priority: "normal",
      });
      createdReviewTasks.push("human_action");
    }

    if (
      parsed.media?.type === "image" ||
      parsed.media?.type === "document"
    ) {
      await tx.insert(tasks).values({
        kind: "media_review",
        ownerType: "human",
        inquiryId: inquiry.id,
        travelerId: traveler.id,
        title: `Review inbound ${parsed.media.type} attachment`,
        description: `Inbound ${parsed.media.type} (${parsed.media.storage_ref_or_file_id}) received on ${parsed.channel} message ${parsed.message_id}. Vision LLM is disabled in V1.`,
        priority: "normal",
      });
      createdReviewTasks.push("media_review");
    }

    // 7. Mark webhook event processed.
    await tx
      .update(webhookEvents)
      .set({
        status: "processed",
        processedAt: new Date(),
      })
      .where(eq(webhookEvents.id, webhookEvent.id));

    return {
      deduplicated: false as const,
      webhookEventId: webhookEvent.id,
      travelerId: traveler.id,
      inquiryId: inquiry.id,
      messageId: message.id,
      isNewInquiry,
      botPaused: inquiry.botPaused,
      createdReviewTasks,
    };
  });
}
