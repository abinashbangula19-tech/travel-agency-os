CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TYPE "public"."channel" AS ENUM('telegram', 'whatsapp', 'web');--> statement-breakpoint
CREATE TYPE "public"."inquiry_source" AS ENUM('meta_ads', 'telegram_test', 'whatsapp', 'web', 'referral');--> statement-breakpoint
CREATE TYPE "public"."inquiry_status" AS ENUM('new', 'qualifying', 'qualified', 'researching', 'quote_pending_approval', 'quote_sent', 'awaiting_deposit', 'won', 'lost');--> statement-breakpoint
CREATE TYPE "public"."memory_scope" AS ENUM('customer', 'ops');--> statement-breakpoint
CREATE TYPE "public"."memory_type" AS ENUM('preference', 'trip_history', 'supplier_lesson', 'win_loss', 'ops_note');--> statement-breakpoint
CREATE TYPE "public"."message_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."occupancy_type" AS ENUM('twin', 'triple', 'quad', 'family_room');--> statement-breakpoint
CREATE TYPE "public"."quote_origin" AS ENUM('catalog', 'custom');--> statement-breakpoint
CREATE TYPE "public"."quote_source_mode" AS ENUM('public', 'portal', 'rfq');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('draft', 'pending_approval', 'approved', 'sent', 'accepted', 'rejected', 'expired');--> statement-breakpoint
CREATE TYPE "public"."rate_unit" AS ENUM('per_room_night', 'per_vehicle_day', 'per_day', 'per_trip', 'per_person', 'per_child_with_bed', 'per_child_no_bed');--> statement-breakpoint
CREATE TYPE "public"."rfq_status" AS ENUM('sent', 'replied', 'escalated', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."season_band" AS ENUM('off_peak', 'standard', 'peak');--> statement-breakpoint
CREATE TYPE "public"."traveler_segment" AS ENUM('student', 'family', 'couple', 'corporate', 'group', 'senior', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."sender_role" AS ENUM('customer', 'customer_agent', 'human_agent', 'system');--> statement-breakpoint
CREATE TYPE "public"."supplier_type" AS ENUM('hotel', 'transport', 'guide', 'activity', 'dmc');--> statement-breakpoint
CREATE TYPE "public"."task_kind" AS ENUM('human_action', 'quote_approval', 'rfq_quote_verify', 'payment_approval', 'cohort_approval', 'media_review', 'research_job', 'dlq_review');--> statement-breakpoint
CREATE TYPE "public"."task_owner_type" AS ENUM('human', 'worker');--> statement-breakpoint
CREATE TYPE "public"."task_priority" AS ENUM('low', 'normal', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('open', 'in_progress', 'blocked', 'done', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."template_category" AS ENUM('utility', 'marketing');--> statement-breakpoint
CREATE TYPE "public"."vault_permission_mode" AS ENUM('read_only', 'booking_draft', 'autonomous_book');--> statement-breakpoint
CREATE TYPE "public"."vault_portal_status" AS ENUM('active', 'auth_challenge', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('verified', 'needs_owner_confirm', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."webhook_provider" AS ENUM('n8n_inbound', 'n8n_rfq', 'n8n_dlq');--> statement-breakpoint
CREATE TYPE "public"."webhook_status" AS ENUM('received', 'processed', 'failed');--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inquiry_id" uuid NOT NULL,
	"traveler_id" uuid NOT NULL,
	"direction" "message_direction" NOT NULL,
	"sender_role" "sender_role" NOT NULL,
	"channel" "channel" NOT NULL,
	"external_message_id" text,
	"text" text NOT NULL,
	"media_meta" jsonb,
	"delivery_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "traveler_profiles" (
	"traveler_id" uuid PRIMARY KEY NOT NULL,
	"segment" "traveler_segment" DEFAULT 'unknown' NOT NULL,
	"budget_min_inr" integer,
	"budget_max_inr" integer,
	"comfort_tier" text,
	"dietary" text,
	"pace" text,
	"language_style" text DEFAULT 'en' NOT NULL,
	"home_city" text,
	"semester_end_months" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"school_break_windows" text[] DEFAULT '{}'::text[] NOT NULL,
	"preferred_destinations" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_trip_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "travelers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" "channel" NOT NULL,
	"channel_user_id" text NOT NULL,
	"phone_e164" text,
	"display_name" text,
	"email_lower" text,
	"marketing_opt_in" boolean DEFAULT false NOT NULL,
	"marketing_opt_out_at" timestamp with time zone,
	"last_proactive_outreach_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trip_inquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"traveler_id" uuid NOT NULL,
	"source" "inquiry_source" NOT NULL,
	"external_lead_id" text,
	"status" "inquiry_status" DEFAULT 'new' NOT NULL,
	"bot_paused" boolean DEFAULT false NOT NULL,
	"ad_id" text,
	"ctwa_clid" text,
	"campaign_tag" text,
	"capi_qualified_sent_at" timestamp with time zone,
	"capi_purchase_sent_at" timestamp with time zone,
	"trip_draft" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"conversation_summary" text,
	"last_consolidated_msg_id" uuid,
	"last_inbound_at" timestamp with time zone,
	"next_follow_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text NOT NULL,
	"provider" "webhook_provider" NOT NULL,
	"status" "webhook_status" DEFAULT 'received' NOT NULL,
	"payload_hash" text NOT NULL,
	"error_message" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "message_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"channel_template_name" text NOT NULL,
	"category" "template_category" NOT NULL,
	"body_preview" text NOT NULL,
	"variable_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"destination" text NOT NULL,
	"duration_days" integer NOT NULL,
	"segment_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"season_band" "season_band" DEFAULT 'standard' NOT NULL,
	"base_pax" integer NOT NULL,
	"occupancy_type" "occupancy_type" NOT NULL,
	"base_net_cost_inr" integer NOT NULL,
	"extra_adult_net_inr" integer DEFAULT 0 NOT NULL,
	"child_no_bed_net_inr" integer DEFAULT 0 NOT NULL,
	"tax_included" boolean DEFAULT false NOT NULL,
	"default_margin_pct" numeric(6, 2) NOT NULL,
	"inclusions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exclusions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inquiry_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"origin" "quote_origin" NOT NULL,
	"status" "quote_status" DEFAULT 'draft' NOT NULL,
	"options_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"selected_option" text,
	"net_total_inr" integer NOT NULL,
	"sell_total_inr" integer NOT NULL,
	"tax_inr" integer NOT NULL,
	"deposit_required_inr" integer NOT NULL,
	"profit_inr" integer NOT NULL,
	"margin_pct" numeric(6, 2) NOT NULL,
	"payment_link_url" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"deposit_confirmed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inquiry_id" uuid,
	"rfq_id" uuid,
	"destination" text NOT NULL,
	"item_type" text NOT NULL,
	"check_in_date" date,
	"check_out_date" date,
	"pax_tier" text NOT NULL,
	"occupancy_type" "occupancy_type",
	"supplier_name" text NOT NULL,
	"net_cost_inr" integer NOT NULL,
	"tax_included" boolean DEFAULT false NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"source_mode" "quote_source_mode" NOT NULL,
	"verification_status" "verification_status" DEFAULT 'needs_owner_confirm' NOT NULL,
	"source_url" text,
	"portal_id" uuid,
	"raw_excerpt" text,
	"valid_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_name" text NOT NULL,
	"supplier_type" "supplier_type" NOT NULL,
	"destination" text NOT NULL,
	"season_band" "season_band" DEFAULT 'standard' NOT NULL,
	"occupancy_or_capacity" text,
	"item_label" text NOT NULL,
	"net_cost_inr" integer NOT NULL,
	"tax_included" boolean DEFAULT false NOT NULL,
	"unit" "rate_unit" NOT NULL,
	"contact_handle" text,
	"contact_channel" text,
	"valid_until" timestamp with time zone NOT NULL,
	"reliability_notes" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_rfqs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rfq_code" text NOT NULL,
	"inquiry_id" uuid NOT NULL,
	"supplier_name" text NOT NULL,
	"channel" text NOT NULL,
	"contact_handle" text NOT NULL,
	"request_summary" text NOT NULL,
	"status" "rfq_status" DEFAULT 'sent' NOT NULL,
	"reminder_due_at" timestamp with time zone NOT NULL,
	"raw_reply" text,
	"replied_at" timestamp with time zone,
	"parsed_quote_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agency_playbooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "memory_scope" NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"content_md" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "memory_scope" NOT NULL,
	"entity_id" uuid,
	"memory_type" "memory_type" NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(768) NOT NULL,
	"embedding_model" text NOT NULL,
	"source_ref" text,
	"superseded_by" uuid,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_usage_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_role" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"total_tokens" integer DEFAULT 0 NOT NULL,
	"cost_inr" numeric(12, 6) DEFAULT 0 NOT NULL,
	"traveler_id" uuid,
	"inquiry_id" uuid,
	"task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inquiry_status_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inquiry_id" uuid NOT NULL,
	"from_status" "inquiry_status",
	"to_status" "inquiry_status" NOT NULL,
	"actor" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_portal_vault" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"portal_name" text NOT NULL,
	"login_url" text NOT NULL,
	"allowed_domains" text[] NOT NULL,
	"permission_mode" "vault_permission_mode" DEFAULT 'read_only' NOT NULL,
	"spend_limit_inr" integer DEFAULT 0 NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"auth_tag" text NOT NULL,
	"storage_state_ciphertext" text,
	"last_status" "vault_portal_status" DEFAULT 'active' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "task_kind" NOT NULL,
	"owner_type" "task_owner_type" NOT NULL,
	"inquiry_id" uuid,
	"traveler_id" uuid,
	"quote_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"priority" "task_priority" DEFAULT 'normal' NOT NULL,
	"status" "task_status" DEFAULT 'open' NOT NULL,
	"due_at" timestamp with time zone,
	"result_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"portal_id" uuid,
	"portal_name" text NOT NULL,
	"job_id" text,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"actor" text NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_inquiry_id_trip_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."trip_inquiries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_traveler_id_travelers_id_fk" FOREIGN KEY ("traveler_id") REFERENCES "public"."travelers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traveler_profiles" ADD CONSTRAINT "traveler_profiles_traveler_id_travelers_id_fk" FOREIGN KEY ("traveler_id") REFERENCES "public"."travelers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_inquiries" ADD CONSTRAINT "trip_inquiries_traveler_id_travelers_id_fk" FOREIGN KEY ("traveler_id") REFERENCES "public"."travelers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_inquiry_id_trip_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."trip_inquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_quotes" ADD CONSTRAINT "supplier_quotes_inquiry_id_trip_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."trip_inquiries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_quotes" ADD CONSTRAINT "supplier_quotes_rfq_id_supplier_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."supplier_rfqs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_quotes" ADD CONSTRAINT "supplier_quotes_portal_id_supplier_portal_vault_id_fk" FOREIGN KEY ("portal_id") REFERENCES "public"."supplier_portal_vault"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_rfqs" ADD CONSTRAINT "supplier_rfqs_inquiry_id_trip_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."trip_inquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_superseded_by_agent_memories_id_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."agent_memories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_traveler_id_travelers_id_fk" FOREIGN KEY ("traveler_id") REFERENCES "public"."travelers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_inquiry_id_trip_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."trip_inquiries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiry_status_audit_logs" ADD CONSTRAINT "inquiry_status_audit_logs_inquiry_id_trip_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."trip_inquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_inquiry_id_trip_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."trip_inquiries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_traveler_id_travelers_id_fk" FOREIGN KEY ("traveler_id") REFERENCES "public"."travelers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_audit_logs" ADD CONSTRAINT "vault_audit_logs_portal_id_supplier_portal_vault_id_fk" FOREIGN KEY ("portal_id") REFERENCES "public"."supplier_portal_vault"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "messages_channel_external_msg_uidx" ON "messages" USING btree ("channel","external_message_id") WHERE "messages"."external_message_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "messages_inquiry_created_idx" ON "messages" USING btree ("inquiry_id","created_at");--> statement-breakpoint
CREATE INDEX "traveler_profiles_segment_last_trip_idx" ON "traveler_profiles" USING btree ("segment","last_trip_at");--> statement-breakpoint
CREATE UNIQUE INDEX "travelers_channel_user_uidx" ON "travelers" USING btree ("channel","channel_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "travelers_phone_e164_uidx" ON "travelers" USING btree ("phone_e164") WHERE "travelers"."phone_e164" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "trip_inquiries_source_external_lead_uidx" ON "trip_inquiries" USING btree ("source","external_lead_id") WHERE "trip_inquiries"."external_lead_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "trip_inquiries_traveler_status_idx" ON "trip_inquiries" USING btree ("traveler_id","status");--> statement-breakpoint
CREATE INDEX "trip_inquiries_status_created_idx" ON "trip_inquiries" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "trip_inquiries_next_follow_up_idx" ON "trip_inquiries" USING btree ("next_follow_up_at") WHERE "trip_inquiries"."next_follow_up_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_idempotency_key_uidx" ON "webhook_events" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "message_templates_key_uidx" ON "message_templates" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "packages_slug_uidx" ON "packages" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "packages_active_dest_valid_idx" ON "packages" USING btree ("active","destination","valid_until");--> statement-breakpoint
CREATE INDEX "quotes_inquiry_status_idx" ON "quotes" USING btree ("inquiry_id","status");--> statement-breakpoint
CREATE INDEX "quotes_status_created_idx" ON "quotes" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "supplier_quotes_cache_lookup_idx" ON "supplier_quotes" USING btree ("destination","item_type","check_in_date","pax_tier","verification_status","valid_until");--> statement-breakpoint
CREATE INDEX "supplier_rates_lookup_idx" ON "supplier_rates" USING btree ("destination","supplier_type","season_band","valid_until");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_rfqs_code_uidx" ON "supplier_rfqs" USING btree ("rfq_code");--> statement-breakpoint
CREATE INDEX "supplier_rfqs_status_reminder_idx" ON "supplier_rfqs" USING btree ("status","reminder_due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agency_playbooks_key_uidx" ON "agency_playbooks" USING btree ("key");--> statement-breakpoint
CREATE INDEX "agent_memories_embedding_hnsw_idx" ON "agent_memories" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "agent_memories_scope_entity_model_active_idx" ON "agent_memories" USING btree ("scope","entity_id","embedding_model") WHERE "agent_memories"."superseded_by" IS NULL;--> statement-breakpoint
CREATE INDEX "ai_usage_logs_created_idx" ON "ai_usage_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_usage_logs_inquiry_created_idx" ON "ai_usage_logs" USING btree ("inquiry_id","created_at");--> statement-breakpoint
CREATE INDEX "inquiry_status_audit_logs_inquiry_created_idx" ON "inquiry_status_audit_logs" USING btree ("inquiry_id","created_at");--> statement-breakpoint
CREATE INDEX "tasks_owner_status_priority_due_idx" ON "tasks" USING btree ("owner_type","status","priority","due_at");--> statement-breakpoint
CREATE INDEX "vault_audit_logs_portal_created_idx" ON "vault_audit_logs" USING btree ("portal_id","created_at");