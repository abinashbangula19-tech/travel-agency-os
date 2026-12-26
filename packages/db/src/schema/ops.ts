import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { quotes } from "./catalog.js";
import {
  inquiryStatusEnum,
  memoryScopeEnum,
  memoryTypeEnum,
  taskKindEnum,
  taskOwnerTypeEnum,
  taskPriorityEnum,
  taskStatusEnum,
  vaultPermissionModeEnum,
  vaultPortalStatusEnum,
} from "./enums.js";
import { travelers, tripInquiries } from "./travelers.js";

export const agentMemories = pgTable(
  "agent_memories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scope: memoryScopeEnum("scope").notNull(),
    entityId: uuid("entity_id"),
    memoryType: memoryTypeEnum("memory_type").notNull(),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 768 }).notNull(),
    embeddingModel: text("embedding_model").notNull(),
    sourceRef: text("source_ref"),
    supersededBy: uuid("superseded_by").references(
      (): AnyPgColumn => agentMemories.id,
      { onDelete: "set null" },
    ),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("agent_memories_embedding_hnsw_idx").using(
      "hnsw",
      t.embedding.op("vector_cosine_ops"),
    ),
    index("agent_memories_scope_entity_model_active_idx")
      .on(t.scope, t.entityId, t.embeddingModel)
      .where(sql`${t.supersededBy} IS NULL`),
  ],
);

export const agencyPlaybooks = pgTable(
  "agency_playbooks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scope: memoryScopeEnum("scope").notNull(),
    key: text("key").notNull(),
    title: text("title").notNull(),
    contentMd: text("content_md").notNull(),
    active: boolean("active").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("agency_playbooks_key_uidx").on(t.key)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: taskKindEnum("kind").notNull(),
    ownerType: taskOwnerTypeEnum("owner_type").notNull(),
    inquiryId: uuid("inquiry_id").references(() => tripInquiries.id, {
      onDelete: "set null",
    }),
    travelerId: uuid("traveler_id").references(() => travelers.id, {
      onDelete: "set null",
    }),
    quoteId: uuid("quote_id").references(() => quotes.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    description: text("description"),
    priority: taskPriorityEnum("priority").notNull().default("normal"),
    status: taskStatusEnum("status").notNull().default("open"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    resultSummary: text("result_summary"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("tasks_owner_status_priority_due_idx").on(
      t.ownerType,
      t.status,
      t.priority,
      t.dueAt,
    ),
  ],
);

export const supplierPortalVault = pgTable("supplier_portal_vault", {
  id: uuid("id").defaultRandom().primaryKey(),
  portalName: text("portal_name").notNull(),
  loginUrl: text("login_url").notNull(),
  allowedDomains: text("allowed_domains").array().notNull(),
  permissionMode: vaultPermissionModeEnum("permission_mode")
    .notNull()
    .default("read_only"),
  spendLimitInr: integer("spend_limit_inr").notNull().default(0),
  keyVersion: integer("key_version").notNull().default(1),
  secretCiphertext: text("secret_ciphertext").notNull(),
  iv: text("iv").notNull(),
  authTag: text("auth_tag").notNull(),
  storageStateCiphertext: text("storage_state_ciphertext"),
  lastStatus: vaultPortalStatusEnum("last_status").notNull().default("active"),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const inquiryStatusAuditLogs = pgTable(
  "inquiry_status_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inquiryId: uuid("inquiry_id")
      .notNull()
      .references(() => tripInquiries.id, { onDelete: "restrict" }),
    fromStatus: inquiryStatusEnum("from_status"),
    toStatus: inquiryStatusEnum("to_status").notNull(),
    actor: text("actor").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("inquiry_status_audit_logs_inquiry_created_idx").on(
      t.inquiryId,
      t.createdAt,
    ),
  ],
);

export const vaultAuditLogs = pgTable(
  "vault_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    portalId: uuid("portal_id").references(() => supplierPortalVault.id, {
      onDelete: "set null",
    }),
    portalName: text("portal_name").notNull(),
    jobId: text("job_id"),
    action: text("action").notNull(),
    outcome: text("outcome").notNull(),
    actor: text("actor").notNull(),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("vault_audit_logs_portal_created_idx").on(t.portalId, t.createdAt)],
);

export const aiUsageLogs = pgTable(
  "ai_usage_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agentRole: text("agent_role").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    totalTokens: integer("total_tokens").notNull().default(0),
    costInr: numeric("cost_inr", {
      precision: 12,
      scale: 6,
      mode: "number",
    })
      .notNull()
      .default(0),
    travelerId: uuid("traveler_id").references(() => travelers.id, {
      onDelete: "set null",
    }),
    inquiryId: uuid("inquiry_id").references(() => tripInquiries.id, {
      onDelete: "set null",
    }),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("ai_usage_logs_created_idx").on(t.createdAt),
    index("ai_usage_logs_inquiry_created_idx").on(t.inquiryId, t.createdAt),
  ],
);
