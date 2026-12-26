import { pgEnum } from "drizzle-orm/pg-core";

export const channelEnum = pgEnum("channel", ["telegram", "whatsapp", "web"]);

export const inquirySourceEnum = pgEnum("inquiry_source", [
  "meta_ads",
  "telegram_test",
  "whatsapp",
  "web",
  "referral",
]);

export const inquiryStatusEnum = pgEnum("inquiry_status", [
  "new",
  "qualifying",
  "qualified",
  "researching",
  "quote_pending_approval",
  "quote_sent",
  "awaiting_deposit",
  "won",
  "lost",
]);

export const segmentEnum = pgEnum("traveler_segment", [
  "student",
  "family",
  "couple",
  "corporate",
  "group",
  "senior",
  "unknown",
]);

export const messageDirectionEnum = pgEnum("message_direction", ["in", "out"]);

export const senderRoleEnum = pgEnum("sender_role", [
  "customer",
  "customer_agent",
  "human_agent",
  "system",
]);

export const webhookProviderEnum = pgEnum("webhook_provider", [
  "n8n_inbound",
  "n8n_rfq",
  "n8n_dlq",
]);

export const webhookStatusEnum = pgEnum("webhook_status", [
  "received",
  "processed",
  "failed",
]);

export const supplierTypeEnum = pgEnum("supplier_type", [
  "hotel",
  "transport",
  "guide",
  "activity",
  "dmc",
]);

export const rateUnitEnum = pgEnum("rate_unit", [
  "per_room_night",
  "per_vehicle_day",
  "per_day",
  "per_trip",
  "per_person",
  "per_child_with_bed",
  "per_child_no_bed",
]);

export const seasonBandEnum = pgEnum("season_band", [
  "off_peak",
  "standard",
  "peak",
]);

export const rfqStatusEnum = pgEnum("rfq_status", [
  "sent",
  "replied",
  "escalated",
  "cancelled",
]);

export const quoteSourceModeEnum = pgEnum("quote_source_mode", [
  "public",
  "portal",
  "rfq",
]);

export const verificationStatusEnum = pgEnum("verification_status", [
  "verified",
  "needs_owner_confirm",
  "rejected",
]);

export const quoteOriginEnum = pgEnum("quote_origin", ["catalog", "custom"]);

export const quoteStatusEnum = pgEnum("quote_status", [
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "accepted",
  "rejected",
  "expired",
]);

export const templateCategoryEnum = pgEnum("template_category", [
  "utility",
  "marketing",
]);

export const memoryScopeEnum = pgEnum("memory_scope", ["customer", "ops"]);

export const memoryTypeEnum = pgEnum("memory_type", [
  "preference",
  "trip_history",
  "supplier_lesson",
  "win_loss",
  "ops_note",
]);

export const taskKindEnum = pgEnum("task_kind", [
  "human_action",
  "quote_approval",
  "rfq_quote_verify",
  "payment_approval",
  "cohort_approval",
  "media_review",
  "research_job",
  "dlq_review",
]);

export const taskOwnerTypeEnum = pgEnum("task_owner_type", ["human", "worker"]);

export const taskPriorityEnum = pgEnum("task_priority", [
  "low",
  "normal",
  "urgent",
]);

export const taskStatusEnum = pgEnum("task_status", [
  "open",
  "in_progress",
  "blocked",
  "done",
  "cancelled",
]);

export const vaultPermissionModeEnum = pgEnum("vault_permission_mode", [
  "read_only",
  "booking_draft",
  "autonomous_book",
]);

export const vaultPortalStatusEnum = pgEnum("vault_portal_status", [
  "active",
  "auth_challenge",
  "blocked",
]);

export const occupancyTypeEnum = pgEnum("occupancy_type", [
  "twin",
  "triple",
  "quad",
  "family_room",
]);
