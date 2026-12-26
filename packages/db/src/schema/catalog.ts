import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  occupancyTypeEnum,
  quoteOriginEnum,
  quoteSourceModeEnum,
  quoteStatusEnum,
  rateUnitEnum,
  rfqStatusEnum,
  seasonBandEnum,
  supplierTypeEnum,
  templateCategoryEnum,
  verificationStatusEnum,
} from "./enums.js";
import { supplierPortalVault } from "./ops.js";
import { tripInquiries } from "./travelers.js";

export const packages = pgTable(
  "packages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    destination: text("destination").notNull(),
    durationDays: integer("duration_days").notNull(),
    segmentTags: text("segment_tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    seasonBand: seasonBandEnum("season_band").notNull().default("standard"),
    basePax: integer("base_pax").notNull(),
    occupancyType: occupancyTypeEnum("occupancy_type").notNull(),
    baseNetCostInr: integer("base_net_cost_inr").notNull(),
    extraAdultNetInr: integer("extra_adult_net_inr").notNull().default(0),
    childNoBedNetInr: integer("child_no_bed_net_inr").notNull().default(0),
    taxIncluded: boolean("tax_included").notNull().default(false),
    defaultMarginPct: numeric("default_margin_pct", {
      precision: 6,
      scale: 2,
      mode: "number",
    }).notNull(),
    inclusions: jsonb("inclusions")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    exclusions: jsonb("exclusions")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    active: boolean("active").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("packages_slug_uidx").on(t.slug),
    index("packages_active_dest_valid_idx").on(
      t.active,
      t.destination,
      t.validUntil,
    ),
  ],
);

export const supplierRates = pgTable(
  "supplier_rates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supplierName: text("supplier_name").notNull(),
    supplierType: supplierTypeEnum("supplier_type").notNull(),
    destination: text("destination").notNull(),
    seasonBand: seasonBandEnum("season_band").notNull().default("standard"),
    occupancyOrCapacity: text("occupancy_or_capacity"),
    itemLabel: text("item_label").notNull(),
    netCostInr: integer("net_cost_inr").notNull(),
    taxIncluded: boolean("tax_included").notNull().default(false),
    unit: rateUnitEnum("unit").notNull(),
    contactHandle: text("contact_handle"),
    contactChannel: text("contact_channel"),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    reliabilityNotes: text("reliability_notes"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("supplier_rates_lookup_idx").on(
      t.destination,
      t.supplierType,
      t.seasonBand,
      t.validUntil,
    ),
  ],
);

export const supplierRfqs = pgTable(
  "supplier_rfqs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rfqCode: text("rfq_code").notNull(),
    inquiryId: uuid("inquiry_id")
      .notNull()
      .references(() => tripInquiries.id, { onDelete: "restrict" }),
    supplierName: text("supplier_name").notNull(),
    channel: text("channel").notNull(),
    contactHandle: text("contact_handle").notNull(),
    requestSummary: text("request_summary").notNull(),
    status: rfqStatusEnum("status").notNull().default("sent"),
    reminderDueAt: timestamp("reminder_due_at", {
      withTimezone: true,
    }).notNull(),
    rawReply: text("raw_reply"),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    parsedQuoteId: uuid("parsed_quote_id").references(
      (): AnyPgColumn => supplierQuotes.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("supplier_rfqs_code_uidx").on(t.rfqCode),
    index("supplier_rfqs_status_reminder_idx").on(t.status, t.reminderDueAt),
  ],
);

export const supplierQuotes = pgTable(
  "supplier_quotes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inquiryId: uuid("inquiry_id").references(() => tripInquiries.id, {
      onDelete: "set null",
    }),
    rfqId: uuid("rfq_id").references(() => supplierRfqs.id, {
      onDelete: "set null",
    }),
    destination: text("destination").notNull(),
    itemType: text("item_type").notNull(),
    checkInDate: date("check_in_date"),
    checkOutDate: date("check_out_date"),
    paxTier: text("pax_tier").notNull(),
    occupancyType: occupancyTypeEnum("occupancy_type"),
    supplierName: text("supplier_name").notNull(),
    netCostInr: integer("net_cost_inr").notNull(),
    taxIncluded: boolean("tax_included").notNull().default(false),
    currency: text("currency").notNull().default("INR"),
    sourceMode: quoteSourceModeEnum("source_mode").notNull(),
    verificationStatus: verificationStatusEnum("verification_status")
      .notNull()
      .default("needs_owner_confirm"),
    sourceUrl: text("source_url"),
    portalId: uuid("portal_id").references(() => supplierPortalVault.id, {
      onDelete: "set null",
    }),
    rawExcerpt: text("raw_excerpt"),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("supplier_quotes_cache_lookup_idx").on(
      t.destination,
      t.itemType,
      t.checkInDate,
      t.paxTier,
      t.verificationStatus,
      t.validUntil,
    ),
  ],
);

export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inquiryId: uuid("inquiry_id")
      .notNull()
      .references(() => tripInquiries.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    origin: quoteOriginEnum("origin").notNull(),
    status: quoteStatusEnum("status").notNull().default("draft"),
    optionsJson: jsonb("options_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    selectedOption: text("selected_option"),
    netTotalInr: integer("net_total_inr").notNull(),
    sellTotalInr: integer("sell_total_inr").notNull(),
    taxInr: integer("tax_inr").notNull(),
    depositRequiredInr: integer("deposit_required_inr").notNull(),
    profitInr: integer("profit_inr").notNull(),
    marginPct: numeric("margin_pct", {
      precision: 6,
      scale: 2,
      mode: "number",
    }).notNull(),
    paymentLinkUrl: text("payment_link_url"),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    depositConfirmedAt: timestamp("deposit_confirmed_at", {
      withTimezone: true,
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("quotes_inquiry_version_uidx").on(t.inquiryId, t.version),
    index("quotes_inquiry_status_idx").on(t.inquiryId, t.status),
    index("quotes_status_created_idx").on(t.status, t.createdAt),
  ],
);

export const messageTemplates = pgTable(
  "message_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: text("key").notNull(),
    channelTemplateName: text("channel_template_name").notNull(),
    category: templateCategoryEnum("category").notNull(),
    bodyPreview: text("body_preview").notNull(),
    variableKeys: text("variable_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    approved: boolean("approved").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("message_templates_key_uidx").on(t.key)],
);
