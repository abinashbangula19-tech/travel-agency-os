import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  channelEnum,
  inquirySourceEnum,
  inquiryStatusEnum,
  messageDirectionEnum,
  segmentEnum,
  senderRoleEnum,
  webhookProviderEnum,
  webhookStatusEnum,
} from "./enums.js";

export const travelers = pgTable(
  "travelers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    channel: channelEnum("channel").notNull(),
    channelUserId: text("channel_user_id").notNull(),
    phoneE164: text("phone_e164"),
    displayName: text("display_name"),
    emailLower: text("email_lower"),
    marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
    marketingOptOutAt: timestamp("marketing_opt_out_at", { withTimezone: true }),
    lastProactiveOutreachAt: timestamp("last_proactive_outreach_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("travelers_channel_user_uidx").on(t.channel, t.channelUserId),
    uniqueIndex("travelers_phone_e164_uidx")
      .on(t.phoneE164)
      .where(sql`${t.phoneE164} IS NOT NULL`),
  ],
);

export const travelerProfiles = pgTable(
  "traveler_profiles",
  {
    travelerId: uuid("traveler_id")
      .primaryKey()
      .references(() => travelers.id, { onDelete: "cascade" }),
    segment: segmentEnum("segment").notNull().default("unknown"),
    budgetMinInr: integer("budget_min_inr"),
    budgetMaxInr: integer("budget_max_inr"),
    comfortTier: text("comfort_tier"),
    dietary: text("dietary"),
    pace: text("pace"),
    languageStyle: text("language_style").notNull().default("en"),
    homeCity: text("home_city"),
    semesterEndMonths: integer("semester_end_months")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    schoolBreakWindows: text("school_break_windows")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    preferredDestinations: text("preferred_destinations")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lastTripAt: timestamp("last_trip_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("traveler_profiles_segment_last_trip_idx").on(
      t.segment,
      t.lastTripAt,
    ),
  ],
);

export const tripInquiries = pgTable(
  "trip_inquiries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    travelerId: uuid("traveler_id")
      .notNull()
      .references(() => travelers.id, { onDelete: "restrict" }),
    source: inquirySourceEnum("source").notNull(),
    externalLeadId: text("external_lead_id"),
    status: inquiryStatusEnum("status").notNull().default("new"),
    botPaused: boolean("bot_paused").notNull().default(false),
    adId: text("ad_id"),
    ctwaClid: text("ctwa_clid"),
    campaignTag: text("campaign_tag"),
    capiQualifiedSentAt: timestamp("capi_qualified_sent_at", {
      withTimezone: true,
    }),
    capiPurchaseSentAt: timestamp("capi_purchase_sent_at", {
      withTimezone: true,
    }),
    tripDraft: jsonb("trip_draft")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    conversationSummary: text("conversation_summary"),
    lastConsolidatedMsgId: uuid("last_consolidated_msg_id").references(
      (): AnyPgColumn => messages.id,
      { onDelete: "set null" },
    ),
    lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
    nextFollowUpAt: timestamp("next_follow_up_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("trip_inquiries_source_external_lead_uidx")
      .on(t.source, t.externalLeadId)
      .where(sql`${t.externalLeadId} IS NOT NULL`),
    index("trip_inquiries_traveler_status_idx").on(t.travelerId, t.status),
    index("trip_inquiries_status_created_idx").on(t.status, t.createdAt),
    index("trip_inquiries_next_follow_up_idx")
      .on(t.nextFollowUpAt)
      .where(sql`${t.nextFollowUpAt} IS NOT NULL`),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inquiryId: uuid("inquiry_id")
      .notNull()
      .references(() => tripInquiries.id, { onDelete: "cascade" }),
    travelerId: uuid("traveler_id")
      .notNull()
      .references(() => travelers.id, { onDelete: "restrict" }),
    direction: messageDirectionEnum("direction").notNull(),
    senderRole: senderRoleEnum("sender_role").notNull(),
    channel: channelEnum("channel").notNull(),
    externalMessageId: text("external_message_id"),
    text: text("text").notNull(),
    mediaMeta: jsonb("media_meta").$type<Record<string, unknown>>(),
    deliveryStatus: text("delivery_status"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("messages_channel_external_msg_uidx")
      .on(t.channel, t.externalMessageId)
      .where(sql`${t.externalMessageId} IS NOT NULL`),
    index("messages_inquiry_created_idx").on(t.inquiryId, t.createdAt),
  ],
);

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    idempotencyKey: text("idempotency_key").notNull(),
    provider: webhookProviderEnum("provider").notNull(),
    status: webhookStatusEnum("status").notNull().default("received"),
    payloadHash: text("payload_hash").notNull(),
    errorMessage: text("error_message"),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("webhook_events_idempotency_key_uidx").on(t.idempotencyKey),
  ],
);
