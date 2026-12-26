# Slice 1: Foundation, Database Schema & Deterministic Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scaffold the strict TypeScript `pnpm` monorepo (`@travel-os/db` and `@travel-os/core`), ship the full PostgreSQL + `pgvector` + `pg-boss` Drizzle schema and initial migration, and implement & test the deterministic Pricing & Margin Engine, HMAC webhook contracts, AES-256-GCM read-only Credential Vault crypto, idempotent inbound intake service, and transactional status-audit service.

**Architecture:** Two reusable workspace packages (`packages/db` and `packages/core`) with zero AI/LLM runtime code yet, backed by PostgreSQL (`pgvector` `vector(768)` HNSW + `pg-boss` queues on `DATABASE_DIRECT_URL` and pooled queries on `DATABASE_URL`). Every boundary validates inputs/outputs with Zod and runs deterministic unit or real-Postgres integration tests under Vitest against a local `pgvector/pgvector:pg16` Docker container. Slices 2–6 (Scoped MCP Server, Telegram/Customer Agent, Main Ops Agent/CRM, Browser Sandbox/Vault UI, Repeat Cohorts/WhatsApp/Vertex) will each get their own plan once Slice 1 is green.

**Tech Stack:** Node `v22+`, `pnpm` workspaces, TypeScript (`strict: true`, no `any`), Drizzle ORM + `drizzle-kit`, `postgres` (postgres.js), `pg-boss`, Zod, Vitest, Docker `pgvector/pgvector:pg16`.

**Spec:** `docs/superpowers/specs/2026-12-26-travel-agency-os-design.md`

## Global Constraints

- TypeScript `strict: true` across all packages; zero `any` types (`unknown` + Zod parsing only).
- `DATABASE_URL` (Supabase pooled `:6543`) for short-lived app queries; `DATABASE_DIRECT_URL` (direct/Session Pooler `:5432`) for Drizzle migrations and `pg-boss`.
- All DB timestamps use `timestamptz` (`withTimezone: true`); all INR money stored as integer INR (intermediate paise/exact math before deterministic rounding).
- Gross margin formula: `(subtotal_sell_inr - net_total_inr) / subtotal_sell_inr * 100` (default floor `MIN_MARGIN_PCT = 15`); V1 domestic INR-only; `GST_MODE` defaults to `"tour_operator_5_gross"` (`5%` on gross pre-tax sell package) and supports `"service_fee_18_margin"` (`18%` on profit).
- Vector memory standardized at `vector(768)` (`HNSW`, `vector_cosine_ops`) with `embedding_model` column on every row.
- Credential vault uses AES-256-GCM (random 96-bit / 12-byte IV per record), `VAULT_ENCRYPTION_KEY` strictly in `.env` (64-char hex / 32-byte key), and V1 hard-locks `permission_mode = "read_only"` and `spend_limit_inr = 0`.
- Webhook signing uses HMAC-SHA256 (`sha256=<hex>` over `${timestamp}.${rawBody}`) with `crypto.timingSafeEqual` and max clock skew `300s`.
- Every `trip_inquiries` status change writes an immutable `inquiry_status_audit_logs` row inside the same `db.transaction`.
- Every new env var is documented in `.env.example` with safe placeholders; zero hardcoded secrets; run `code-auditor` before every commit.

## Review Focus

1. **Duplicate / replayed inbound webhooks (`Task 6`)**: Delivering the same `idempotency_key` twice (sequentially or concurrently via `Promise.all`) must insert only one `webhook_events`, `travelers`, `trip_inquiries`, and `messages` row and return `{ deduplicated: true }` on retry.
2. **Returning traveler clicking a new ad vs. replying on an active inquiry (`Task 6`)**: A traveler with an existing `won` inquiry (or arriving with a new `referral.campaign_tag` / `ad_id`) must get a new `trip_inquiries` row preserving previous attribution and status, whereas a regular reply attaches to the open inquiry.
3. **Pricing boundary errors: stale rate, unverified RFQ quote, floor breach & tax/rounding (`Task 4`)**: `calculateQuotePricing` must reject `valid_until <= now` (`StaleRateError`), reject `verification_status !== "verified"` (`UnverifiedQuoteError`), reject `margin_pct < min_margin_pct` (`MarginBelowFloorError`), and compute exact integer totals for both `tour_operator_5_gross` (`5%`) and `service_fee_18_margin` (`18%`) with `tax_included: true | false`.
4. **Vault tamper detection & V1 write-escalation rejection (`Task 5`)**: Modifying any byte of `secret_ciphertext`, `iv`, or `auth_tag` must throw during AES-256-GCM decryption, and attempting `permission_mode: "booking_draft" | "autonomous_book"`, `spend_limit_inr > 0`, or empty/wildcard `allowed_domains` must fail with `VaultPolicyViolationError`.
5. **Webhook replay/timing rejection & duplicate-phone traveler collision (`Task 3` & `Task 6`)**: Signatures with timestamp skew `> 300s` or mismatched byte length must return `{ valid: false }` without throwing; a Telegram traveler sharing a `phone_e164` already owned by another traveler must NOT throw a Postgres unique violation or silently merge — it must leave `phone_e164` null/unmerged and open a `human_action` review task.

## File Structure

- Root:
  - `package.json` — workspace scripts (`typecheck`, `test`, `test:integration`, `db:generate`, `db:migrate`)
  - `pnpm-workspace.yaml` — declares `packages/*` and `apps/*`
  - `tsconfig.base.json` — strict shared TypeScript compiler config (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes: false`, `ES2022`, `NodeNext`)
  - `vitest.config.ts` — unit test config (excludes `*.integration.test.ts`)
  - `vitest.integration.config.ts` — integration test config (`*.integration.test.ts`, sequential fork/file pool for clean DB assertions)
  - `.gitignore` — excludes `node_modules/`, `dist/`, `.env`, `.env.local`, `coverage/`
  - `.env.example` — documented safe placeholders for every env var introduced in Slice 1
  - `docker-compose.test.yml` — ephemeral `pgvector/pgvector:pg16` test database on port `5439`
- `packages/db/` (`@travel-os/db`):
  - `package.json`, `tsconfig.json`, `drizzle.config.ts`
  - `src/client.ts` — `createPooledDb`, `createDirectDb`, `DbClient`
  - `src/schema/enums.ts` — all shared `pgEnum` definitions matching spec §9
  - `src/schema/travelers.ts` — `travelers`, `traveler_profiles`, `trip_inquiries`, `messages`, `webhook_events`
  - `src/schema/catalog.ts` — `packages`, `supplier_rates`, `supplier_rfqs`, `supplier_quotes`, `quotes`, `message_templates`
  - `src/schema/ops.ts` — `agent_memories`, `agency_playbooks`, `tasks`, `supplier_portal_vault`, `inquiry_status_audit_logs`, `vault_audit_logs`, `ai_usage_logs`
  - `src/schema/index.ts` — barrel export of enums and all 18 tables
  - `src/queue.ts` — `QUEUE_NAMES` and `createJobQueue` wrapping `pg-boss`
  - `src/index.ts` — package entrypoint
  - `drizzle/0000_init.sql` — generated Drizzle migration with `CREATE EXTENSION IF NOT EXISTS vector;` prepended
  - `tests/schema.integration.test.ts` — migration, constraints, `pgvector` HNSW cosine recall, and `pg-boss` smoke test
- `packages/core/` (`@travel-os/core`):
  - `package.json`, `tsconfig.json`
  - `src/env.ts` — Zod environment validator (`parseCoreEnv`)
  - `src/contracts/webhooks.ts` — Zod contracts + HMAC-SHA256 sign/verify
  - `src/pricing/engine.ts` — deterministic Pricing & Margin Engine
  - `src/vault/crypto.ts` — AES-256-GCM encryption + V1 `read_only` policy guard
  - `src/services/phone.ts` — `normalizePhoneE164`
  - `src/services/inquiry-intake.ts` — idempotent `ingestInboundMessage`
  - `src/services/inquiry-status.ts` — `transitionInquiryStatus`, `setInquiryBotPaused`, `isTripDraftQualified`
  - `src/index.ts` — package entrypoint
  - `tests/{env,webhooks,pricing,vault-crypto}.test.ts` and `tests/{inquiry-intake,inquiry-status}.integration.test.ts`

---

### Task 1: Monorepo Workspace, Strict TS Config, Env Validator & Test Postgres

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `vitest.integration.config.ts`, `.gitignore`, `.env.example`, `docker-compose.test.yml`
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/env.ts`
- Test: `packages/core/tests/env.test.ts`

**Interfaces:**
- Produces:
  - `CoreEnv` (`{ DATABASE_URL: string; DATABASE_DIRECT_URL: string; N8N_WEBHOOK_SECRET: string; VAULT_ENCRYPTION_KEY: string; GST_MODE: "tour_operator_5_gross" | "service_fee_18_margin"; MIN_MARGIN_PCT: number; DEFAULT_DEPOSIT_PCT: number }`)
  - `parseCoreEnv(input: Record<string, string | undefined>): CoreEnv`

- [ ] **Step 1: Scaffold root workspace files, `.env.example`, `.gitignore`, `docker-compose.test.yml`, and `packages/core` manifest**

  Pin compatible stable versions at install time (`typescript`, `zod`, `vitest`, `@types/node`). Root scripts: `typecheck` (`pnpm -r typecheck`), `test` (`vitest run`), `test:integration` (`vitest run -c vitest.integration.config.ts`). `.env.example` documents `DATABASE_URL`, `DATABASE_DIRECT_URL`, `N8N_WEBHOOK_SECRET`, `VAULT_ENCRYPTION_KEY`, `GST_MODE=tour_operator_5_gross`, `MIN_MARGIN_PCT=15`, `DEFAULT_DEPOSIT_PCT=30` with safe placeholders (and test DB credentials only in `docker-compose.test.yml`). `docker-compose.test.yml` runs `pgvector/pgvector:pg16` mapped to `127.0.0.1:5439:5432` with healthcheck (`pg_isready`). Run `pnpm install`.

- [ ] **Step 2: Write failing test `packages/core/tests/env.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { parseCoreEnv } from "../src/env.js";

const VALID_BASE = {
  DATABASE_URL: "postgresql://user:pass@localhost:6543/postgres",
  DATABASE_DIRECT_URL: "postgresql://user:pass@localhost:5432/postgres",
  N8N_WEBHOOK_SECRET: "a".repeat(32),
  VAULT_ENCRYPTION_KEY: "0123456789abcdef".repeat(4),
};

describe("parseCoreEnv", () => {
  it("parses valid env and applies spec defaults", () => {
    const env = parseCoreEnv(VALID_BASE);
    expect(env.GST_MODE).toBe("tour_operator_5_gross");
    expect(env.MIN_MARGIN_PCT).toBe(15);
    expect(env.DEFAULT_DEPOSIT_PCT).toBe(30);
  });

  it("accepts explicit overrides", () => {
    const env = parseCoreEnv({
      ...VALID_BASE,
      GST_MODE: "service_fee_18_margin",
      MIN_MARGIN_PCT: "12",
      DEFAULT_DEPOSIT_PCT: "40",
    });
    expect(env.GST_MODE).toBe("service_fee_18_margin");
    expect(env.MIN_MARGIN_PCT).toBe(12);
    expect(env.DEFAULT_DEPOSIT_PCT).toBe(40);
  });

  it("rejects missing DATABASE_DIRECT_URL", () => {
    const { DATABASE_DIRECT_URL: _, ...rest } = VALID_BASE;
    expect(() => parseCoreEnv(rest)).toThrow(/DATABASE_DIRECT_URL/);
  });

  it("rejects N8N_WEBHOOK_SECRET shorter than 32 chars", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, N8N_WEBHOOK_SECRET: "short" })
    ).toThrow(/N8N_WEBHOOK_SECRET/);
  });

  it("rejects VAULT_ENCRYPTION_KEY that is not 64 hex chars", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, VAULT_ENCRYPTION_KEY: "not-hex" })
    ).toThrow(/VAULT_ENCRYPTION_KEY/);
  });

  it("rejects invalid GST_MODE", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, GST_MODE: "invalid_mode" })
    ).toThrow(/GST_MODE/);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run packages/core/tests/env.test.ts`
Expected: FAIL (cannot resolve `../src/env.js`).

- [ ] **Step 4: Implement `parseCoreEnv` and `CoreEnv` in `packages/core/src/env.ts`**

  Use Zod `z.object(...)` with URL validation on both DB URLs, `.min(32)` on `N8N_WEBHOOK_SECRET`, `/^[0-9a-fA-F]{64}$/` regex on `VAULT_ENCRYPTION_KEY`, `z.enum(["tour_operator_5_gross", "service_fee_18_margin"]).default("tour_operator_5_gross")`, and `z.coerce.number()` bounded `(0, 95)` for `MIN_MARGIN_PCT` (default `15`) and `[1, 100]` for `DEFAULT_DEPOSIT_PCT` (default `30`). Re-throw clear error message naming the failing key(s) without echoing secret values.

- [ ] **Step 5: Run unit test and typecheck**

Run: `pnpm vitest run packages/core/tests/env.test.ts && pnpm typecheck`
Expected: PASS (6/6 tests, zero TS errors).

- [ ] **Step 6: Audit (`code-auditor`) and commit**

```bash
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json vitest.config.ts vitest.integration.config.ts .gitignore .env.example docker-compose.test.yml packages/core/package.json packages/core/tsconfig.json packages/core/src/env.ts packages/core/tests/env.test.ts
git commit -m "chore: scaffold monorepo workspace and core env validation"
```

---

### Task 2: Drizzle ORM Schema (`@travel-os/db`), `pgvector` Migration & `pg-boss` Bootstrap

**Files:**
- Create: `packages/db/package.json`, `packages/db/tsconfig.json`, `packages/db/drizzle.config.ts`
- Create: `packages/db/src/client.ts`, `packages/db/src/queue.ts`, `packages/db/src/index.ts`
- Create: `packages/db/src/schema/{enums,travelers,catalog,ops,index}.ts`
- Create (generated): `packages/db/drizzle/0000_init.sql` (and `drizzle/meta/*`)
- Test: `packages/db/tests/schema.integration.test.ts`

**Interfaces:**
- Produces:
  - `createPooledDb(url: string): { db: DbClient; close(): Promise<void> }` (`max: 10`, `prepare: false` for Supavisor transaction pooler compatibility)
  - `createDirectDb(directUrl: string): { db: DbClient; close(): Promise<void> }`
  - `type DbClient` (Drizzle `PostgresJsDatabase<typeof schema>`)
  - All 18 tables from spec §9 exported from `packages/db/src/schema/index.ts` and `@travel-os/db`:
    - `travelers`, `travelerProfiles`, `tripInquiries`, `messages`, `webhookEvents`
    - `packages`, `supplierRates`, `supplierRfqs`, `supplierQuotes`, `quotes`, `messageTemplates`
    - `agentMemories`, `agencyPlaybooks`, `tasks`, `supplierPortalVault`, `inquiryStatusAuditLogs`, `vaultAuditLogs`, `aiUsageLogs`
  - All enums in `src/schema/enums.ts` matching spec §9 (`channelEnum`, `inquirySourceEnum`, `inquiryStatusEnum`, `segmentEnum`, `messageDirectionEnum`, `senderRoleEnum`, `webhookProviderEnum`, `webhookStatusEnum`, `supplierTypeEnum`, `rateUnitEnum`, `seasonBandEnum`, `rfqStatusEnum`, `quoteSourceModeEnum`, `verificationStatusEnum`, `quoteOriginEnum`, `quoteStatusEnum`, `templateCategoryEnum`, `memoryScopeEnum`, `memoryTypeEnum`, `taskKindEnum`, `taskOwnerTypeEnum`, `taskPriorityEnum`, `taskStatusEnum`, `vaultPermissionModeEnum`, `vaultPortalStatusEnum`, `occupancyTypeEnum`)
  - `QUEUE_NAMES` (`{ sourcingResearch: "sourcing_research", rfqReplyParser: "rfq_reply_parser", itineraryBuilder: "itinerary_builder", memoryConsolidator: "memory_consolidator", cohortDrafter: "cohort_drafter", supplierRfq: "supplier_rfq" } as const`)
  - `createJobQueue(directUrl: string): Promise<PgBoss>` (schema `"pgboss"`, ensures all `QUEUE_NAMES` exist after `start()`)

- [ ] **Step 1: Add `packages/db` manifest & config (`drizzle-orm`, `postgres`, `pg-boss`, `drizzle-kit`, `dotenv`) and run `pnpm install`**

  `packages/db/drizzle.config.ts` points to `./src/schema/index.ts`, outputs `./drizzle`, dialect `"postgresql"`, using `process.env.DATABASE_DIRECT_URL`. Add `db:generate` and `db:migrate` scripts.

- [ ] **Step 2: Write failing integration test `packages/db/tests/schema.integration.test.ts`**

```ts
import { sql, eq, cosineDistance } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agentMemories,
  createDirectDb,
  createJobQueue,
  QUEUE_NAMES,
  travelers,
} from "../src/index.js";

const TEST_DB_URL =
  process.env.TEST_DATABASE_DIRECT_URL ??
  "postgresql://travelos:travelos_test@127.0.0.1:5439/travelos_test";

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
];

// Key assertions:
// 1. migrate(db, { migrationsFolder: "./drizzle" }) succeeds idempotently.
// 2. All 18 tables exist in information_schema.tables (table_schema = 'public').
// 3. Partial unique index on travelers.phone_e164 allows two NULL rows and rejects duplicate non-null phone_e164.
// 4. Inserting 2 agent_memories rows with vector(768) under embedding_model="openrouter/test-768"
//    and 1 row under "vertex/gemini-embedding-001", querying cosineDistance filtered by
//    embedding_model="openrouter/test-768" returns the closest matching vector first.
// 5. createJobQueue(TEST_DB_URL) starts cleanly, sends { inquiryId: "test-1" } to
//    QUEUE_NAMES.sourcingResearch, fetches it back, and stops cleanly.
```

- [ ] **Step 3: Start test Postgres and run integration test to verify it fails**

Run: `docker compose -f docker-compose.test.yml up -d --wait && pnpm vitest run -c vitest.integration.config.ts packages/db/tests/schema.integration.test.ts`
Expected: FAIL (modules/migrations missing).

- [ ] **Step 4: Implement `src/schema/{enums,travelers,catalog,ops,index}.ts`, `src/client.ts`, `src/queue.ts`, `src/index.ts`**

  Use `timestamp(..., { withTimezone: true })` everywhere, `uuid(...).defaultRandom().primaryKey()`, integer INR columns (`integer`), `vector("embedding", { dimensions: 768 })` with `index(...).using("hnsw", table.embedding.op("vector_cosine_ops"))`, and every unique/partial index listed in spec §9:
  - `travelers`: unique `(channel, channel_user_id)`; partial unique `(phone_e164) WHERE phone_e164 IS NOT NULL`.
  - `trip_inquiries`: partial unique `(source, external_lead_id) WHERE external_lead_id IS NOT NULL`; indexes `(traveler_id, status)`, `(status, created_at)`, partial `(next_follow_up_at) WHERE next_follow_up_at IS NOT NULL`.
  - `messages`: partial unique `(channel, external_message_id) WHERE external_message_id IS NOT NULL`; index `(inquiry_id, created_at)`.
  - `webhook_events`: unique `idempotency_key`.
  - `packages`: unique `slug`; index `(active, destination, valid_until)`.
  - `supplier_rates`: index `(destination, supplier_type, season_band, valid_until)`.
  - `supplier_rfqs`: unique `rfq_code`; index `(status, reminder_due_at)`.
  - `supplier_quotes`: index `(destination, item_type, check_in_date, pax_tier, verification_status, valid_until)`.
  - `quotes`: indexes `(inquiry_id, status)`, `(status, created_at)`.
  - `message_templates`: unique `key`.
  - `agent_memories`: HNSW cosine index + partial index `(scope, entity_id, embedding_model) WHERE superseded_by IS NULL`.
  - `agency_playbooks`: unique `key`.
  - `tasks`: index `(owner_type, status, priority, due_at)`.

- [ ] **Step 5: Generate initial migration and prepend `CREATE EXTENSION IF NOT EXISTS vector;`**

Run: `pnpm --filter @travel-os/db db:generate`
Ensure line 1 of `packages/db/drizzle/0000_init.sql` is `CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint`. (Verify zero destructive DDL statements exist.)

- [ ] **Step 6: Run integration test and typecheck**

Run: `pnpm vitest run -c vitest.integration.config.ts packages/db/tests/schema.integration.test.ts && pnpm typecheck`
Expected: PASS (all 18 tables, partial unique phone index, filtered HNSW vector recall, `pg-boss` send/fetch, zero TS errors).

- [ ] **Step 7: Audit (`code-auditor`) and commit**

```bash
git add package.json pnpm-lock.yaml packages/db/
git commit -m "feat(db): add Drizzle schema, pgvector migration, and pg-boss queue setup"
```

---

### Task 3: Normalized Webhook Contracts & HMAC-SHA256 Signing (`@travel-os/core`)

**Files:**
- Create: `packages/core/src/contracts/webhooks.ts`
- Test: `packages/core/tests/webhooks.test.ts`

**Interfaces:**
- Produces:
  - `InboundMessageEventSchema`, `type InboundMessageEvent` (matches spec §5.1 verbatim)
  - `OutboundMessageCommandSchema`, `type OutboundMessageCommand` (matches spec §5.1 verbatim)
  - `InboundSupplierRfqReplySchema`, `type InboundSupplierRfqReply` (matches spec §5.1 verbatim)
  - `signWebhookPayload(rawBody: string, secret: string, timestampSec?: number): { timestamp: string; signature: string }`
  - `verifyWebhookSignature(args: { rawBody: string; timestamp: string; signature: string; secret: string; nowSec?: number; maxSkewSec?: number }): { valid: true } | { valid: false; reason: "missing_headers" | "invalid_timestamp" | "timestamp_skew" | "invalid_signature" }`

- [ ] **Step 1: Write failing test `packages/core/tests/webhooks.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  InboundMessageEventSchema,
  signWebhookPayload,
  verifyWebhookSignature,
} from "../src/contracts/webhooks.js";

const SECRET = "s".repeat(32);

describe("webhook signing & verification", () => {
  it("accepts a valid HMAC-SHA256 signature within 300s skew", () => {
    const rawBody = JSON.stringify({ hello: "world" });
    const nowSec = 1_700_000_000;
    const { timestamp, signature } = signWebhookPayload(rawBody, SECRET, nowSec);
    expect(
      verifyWebhookSignature({ rawBody, timestamp, signature, secret: SECRET, nowSec: nowSec + 120 })
    ).toEqual({ valid: true });
  });

  it("rejects tampered body", () => {
    const nowSec = 1_700_000_000;
    const { timestamp, signature } = signWebhookPayload('{"a":1}', SECRET, nowSec);
    expect(
      verifyWebhookSignature({ rawBody: '{"a":2}', timestamp, signature, secret: SECRET, nowSec })
    ).toEqual({ valid: false, reason: "invalid_signature" });
  });

  it("rejects wrong-length signature without throwing", () => {
    const nowSec = 1_700_000_000;
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: String(nowSec),
        signature: "sha256=deadbeef",
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });
  });

  it("rejects timestamp skew greater than 300s", () => {
    const nowSec = 1_700_000_000;
    const { timestamp, signature } = signWebhookPayload("{}", SECRET, nowSec - 301);
    expect(
      verifyWebhookSignature({ rawBody: "{}", timestamp, signature, secret: SECRET, nowSec })
    ).toEqual({ valid: false, reason: "timestamp_skew" });
  });

  it("rejects missing or non-numeric timestamp", () => {
    expect(
      verifyWebhookSignature({ rawBody: "{}", timestamp: "", signature: "sha256=00", secret: SECRET })
    ).toEqual({ valid: false, reason: "missing_headers" });
    expect(
      verifyWebhookSignature({ rawBody: "{}", timestamp: "abc", signature: "sha256=00", secret: SECRET })
    ).toEqual({ valid: false, reason: "invalid_timestamp" });
  });
});

describe("InboundMessageEventSchema", () => {
  it("parses Telegram /start ad simulation payload and rejects unknown channel", () => {
    const parsed = InboundMessageEventSchema.parse({
      idempotency_key: "tg:1001",
      channel: "telegram",
      channel_user_id: "98765",
      display_name: "Rohan",
      message_id: "10",
      text: "Hi, Goa trip for 6 college friends",
      referral: { source: "telegram_test", campaign_tag: "ad_goa_students_may" },
      occurred_at: "2026-12-26T06:00:00Z",
    });
    expect(parsed.referral?.campaign_tag).toBe("ad_goa_students_may");
    expect(() =>
      InboundMessageEventSchema.parse({ ...parsed, channel: "sms" })
    ).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/core/tests/webhooks.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/core/src/contracts/webhooks.ts`**

  Build HMAC over `${timestamp}.${rawBody}` formatted as `sha256=<lowercase hex>`; require `/^sha256=[0-9a-f]{64}$/` and compare `Buffer.from(sigHex, "hex")` vs computed digest using `crypto.timingSafeEqual` after length match. Validate `occurred_at` with `z.string().datetime({ offset: true })`.

- [ ] **Step 4: Run tests and typecheck**

Run: `pnpm vitest run packages/core/tests/webhooks.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Audit (`code-auditor`) and commit**

```bash
git add packages/core/src/contracts/webhooks.ts packages/core/tests/webhooks.test.ts
git commit -m "feat(core): add normalized webhook contracts and HMAC-SHA256 verification"
```

---

### Task 4: Deterministic Pricing & Margin Engine (`@travel-os/core`)

**Files:**
- Create: `packages/core/src/pricing/engine.ts`
- Test: `packages/core/tests/pricing.test.ts`

**Interfaces:**
- Produces:
  - `GstMode` (`"tour_operator_5_gross" | "service_fee_18_margin"`)
  - `PricingLineItemSchema`, `type PricingLineItem` (`{ label, sourceType: "rate_card" | "supplier_quote", sourceId, netCostInr, quantity, multiplier, unit, taxIncluded: boolean, verificationStatus: "verified" | "needs_owner_confirm" | "rejected", validUntil: Date, currency?: "INR" }`)
  - `type CalculateQuotePricingInput` (`{ items: PricingLineItem[]; paxCount: number; targetMarginPct: number; minMarginPct: number; gstMode: GstMode; depositPct: number }`)
  - `type QuoteTierResult` (`{ netTotalInr: number; subtotalSellInr: number; profitInr: number; marginPct: number; taxInr: number; sellTotalInr: number; perPersonSellInr: number; depositRequiredInr: number; expiresAt: Date }`)
  - Errors: `StaleRateError`, `UnverifiedQuoteError`, `MarginBelowFloorError`, `UnsupportedCurrencyError`
  - `calculateQuotePricing(input: CalculateQuotePricingInput, now?: Date): QuoteTierResult`
  - `priceCatalogPackage(input: { basePax: number; paxCount: number; extraAdultCount: number; childNoBedCount: number; baseNetCostInr: number; extraAdultNetInr: number; childNoBedNetInr: number; taxIncluded: boolean; targetMarginPct: number; minMarginPct: number; gstMode: GstMode; depositPct: number; validUntil: Date }, now?: Date): QuoteTierResult`
  - `canAutoSendQuote(args: { origin: "catalog" | "custom"; marginPct: number; minMarginPct: number; expiresAt: Date; now?: Date }): boolean`

- Exact math (no float drift):
  - Reject any non-`INR` currency with `UnsupportedCurrencyError` in V1.
  - Reject empty `items`, `targetMarginPct < minMarginPct` (`MarginBelowFloorError`), `validUntil <= now` (`StaleRateError`), and `verificationStatus !== "verified"` (`UnverifiedQuoteError`).
  - Line cost = `Math.round(netCostInr * quantity * multiplier)`.
  - For `taxIncluded: true`, treat `netCostInr` as the exact vendor outflow (never strip vendor GST or inflate profit); compute customer invoice GST solely from `gstMode`:
    - `subtotalSellInr = Math.ceil(netTotalInr / (1 - targetMarginPct / 100))`
    - `profitInr = subtotalSellInr - netTotalInr`
    - `marginPct = Number(((profitInr / subtotalSellInr) * 100).toFixed(2))`
    - If `gstMode === "tour_operator_5_gross"`: `taxInr = Math.round(subtotalSellInr * 0.05)`
    - If `gstMode === "service_fee_18_margin"`: `taxInr = Math.round(profitInr * 0.18)`
    - `sellTotalInr = subtotalSellInr + taxInr`
    - `perPersonSellInr = Math.ceil(sellTotalInr / paxCount)`
    - `depositRequiredInr = Math.ceil(sellTotalInr * (depositPct / 100))`
    - `expiresAt` = earliest `validUntil` across all items.
  - Double-check `marginPct < minMarginPct` after rounding (defense in depth).

- [ ] **Step 1: Write failing test `packages/core/tests/pricing.test.ts`**

  Include tests asserting:
  - `net = 10_000`, `targetMarginPct = 20`, `minMarginPct = 15`, `paxCount = 2`, `depositPct = 30`, `tour_operator_5_gross` → `{ netTotalInr: 10000, subtotalSellInr: 12500, profitInr: 2500, marginPct: 20, taxInr: 625, sellTotalInr: 13125, perPersonSellInr: 6563, depositRequiredInr: 3938 }`.
  - Same input with `service_fee_18_margin` → `taxInr: 450`, `sellTotalInr: 12950`, `perPersonSellInr: 6475`.
  - Multi-unit occupancy scaling (`2 rooms × 3 nights @ ₹2,000 + 1 vehicle × 4 days @ ₹2,500 + 1 child no-bed @ ₹1,500` → `netTotalInr: 23500`).
  - `taxIncluded: true` leaves `netTotalInr` equal to total vendor outflow (never lowers net or inflates profit) while still applying `gstMode` on the invoice.
  - `validUntil <= now` throws `StaleRateError`.
  - `verificationStatus: "needs_owner_confirm"` throws `UnverifiedQuoteError`.
  - `targetMarginPct: 12` with `minMarginPct: 15` throws `MarginBelowFloorError`.
  - `currency: "USD"` throws `UnsupportedCurrencyError`.
  - `priceCatalogPackage` adds extra adults and children accurately and rejects `paxCount < 1`.
  - `canAutoSendQuote`: `true` for `{ origin: "catalog", marginPct: 15, minMarginPct: 15, expiresAt: future }`, `false` for `origin: "custom"` (even at 30% margin), `false` for expired quote, `false` for `marginPct: 14.99`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/core/tests/pricing.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/core/src/pricing/engine.ts`**

- [ ] **Step 4: Run tests and typecheck**

Run: `pnpm vitest run packages/core/tests/pricing.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Audit (`code-auditor`) and commit**

```bash
git add packages/core/src/pricing/engine.ts packages/core/tests/pricing.test.ts
git commit -m "feat(core): add deterministic pricing and margin engine"
```

---

### Task 5: Owner Credential Vault AES-256-GCM Crypto & V1 `read_only` Guard (`@travel-os/core`)

**Files:**
- Create: `packages/core/src/vault/crypto.ts`
- Test: `packages/core/tests/vault-crypto.test.ts`

**Interfaces:**
- Produces:
  - `type EncryptedVaultBlob = { secretCiphertext: string; iv: string; authTag: string }` (base64 strings)
  - `class VaultPolicyViolationError extends Error`
  - `parseVaultMasterKey(hexKey: string): Buffer` (validates 64 hex chars → 32 bytes)
  - `encryptVaultPayload(plaintext: string, masterKey: Buffer): EncryptedVaultBlob` (`aes-256-gcm`, random 12-byte IV)
  - `decryptVaultPayload(blob: EncryptedVaultBlob, masterKey: Buffer): string`
  - `assertV1ReadOnlyPortalPolicy(input: { permissionMode: string; spendLimitInr: number; allowedDomains: string[] }): void`

- [ ] **Step 1: Write failing test `packages/core/tests/vault-crypto.test.ts`**

  Assert:
  - Round-trip `encryptVaultPayload` → `decryptVaultPayload` returns original JSON credential string.
  - Encrypting the same plaintext twice yields different `iv` and `secretCiphertext`.
  - Flipping 1 byte in `secretCiphertext`, `iv`, or `authTag` throws during decryption.
  - `parseVaultMasterKey` rejects short or non-hex keys.
  - `assertV1ReadOnlyPortalPolicy` allows `{ permissionMode: "read_only", spendLimitInr: 0, allowedDomains: ["partner.example.com"] }`.
  - Rejects `booking_draft`, `autonomous_book`, `spendLimitInr: 100`, `allowedDomains: []`, and `allowedDomains: ["*"]` with `VaultPolicyViolationError`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/core/tests/vault-crypto.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/core/src/vault/crypto.ts`**

  Validate domain entries are explicit hostnames without scheme/path/wildcards (`^[a-z0-9.-]+\.[a-z]{2,}$`, case-insensitive).

- [ ] **Step 4: Run tests and typecheck**

Run: `pnpm vitest run packages/core/tests/vault-crypto.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Audit (`code-auditor`) and commit**

```bash
git add packages/core/src/vault/crypto.ts packages/core/tests/vault-crypto.test.ts
git commit -m "feat(core): add AES-256-GCM vault crypto and V1 read_only policy guard"
```

---

### Task 6: Idempotent Inbound Lead Intake & Transactional Inquiry Status Services (`@travel-os/core`)

**Files:**
- Create: `packages/core/src/services/phone.ts`
- Create: `packages/core/src/services/inquiry-intake.ts`
- Create: `packages/core/src/services/inquiry-status.ts`
- Create: `packages/core/src/index.ts`
- Test: `packages/core/tests/inquiry-intake.integration.test.ts`
- Test: `packages/core/tests/inquiry-status.integration.test.ts`

**Interfaces:**
- Consumes: `DbClient` and schema tables from `@travel-os/db` (`Task 2`); `InboundMessageEvent` from `src/contracts/webhooks.ts` (`Task 3`).
- Produces:
  - `normalizePhoneE164(raw: string, defaultCountryCode?: string): string | null` (defaults to `"+91"`, handles spaces/dashes/leading `0`/`91`, rejects `< 8` or `> 15` digits)
  - `TripDraftSchema`, `type TripDraft` (`{ destination?: string; approxDates?: string; durationDays?: number; groupSize?: number; budgetMinInr?: number; budgetMaxInr?: number; pace?: string; dietary?: string; notes?: string }`)
  - `isTripDraftQualified(draft: TripDraft): boolean` (true iff non-empty `destination`, `groupSize >= 1`, and either non-empty `approxDates` or `(budgetMaxInr ?? 0) > 0`)
  - `ingestInboundMessage(db: DbClient, event: InboundMessageEvent): Promise<{ deduplicated: true; webhookEventId: string } | { deduplicated: false; webhookEventId: string; travelerId: string; inquiryId: string; messageId: string; isNewInquiry: boolean; botPaused: boolean; createdReviewTasks: string[] }>`
  - `class InquiryNotFoundError extends Error`
  - `transitionInquiryStatus(db: DbClient, input: { inquiryId: string; toStatus: InquiryStatus; actor: string; reason: string }): Promise<{ inquiryId: string; fromStatus: InquiryStatus; toStatus: InquiryStatus; auditLogId: string }>`
  - `setInquiryBotPaused(db: DbClient, input: { inquiryId: string; paused: boolean; actor: string; reason: string }): Promise<{ inquiryId: string; botPaused: boolean; shouldConsolidateMemory: boolean }>`

- Key transaction & dedupe rules for `ingestInboundMessage`:
  - Wrap inside `db.transaction`:
    1. Insert into `webhook_events` with `idempotency_key`, `provider: "n8n_inbound"`, `payload_hash` (SHA-256 of canonical event JSON), `status: "received"` using `.onConflictDoNothing().returning()`. If no row returned, return `{ deduplicated: true, webhookEventId }` (looking up existing `id`).
    2. Upsert `travelers` on `(channel, channel_user_id)` with `onConflictDoNothing` + re-select so concurrent inserts never fail; ensure `traveler_profiles` row exists (`onConflictDoNothing`).
    3. If `event.phone_e164` normalizes to a valid E.164 string and the traveler currently has `phone_e164 === null`: check if another traveler already owns that phone. If owned, leave `phone_e164` null and insert a `tasks` row (`kind: "human_action"`, `owner_type: "human"`, title noting duplicate phone match); otherwise update `travelers.phone_e164`.
    4. Query traveler's latest open inquiry (`status NOT IN ('won', 'lost')`). Create a **new `trip_inquiries` row** (`status: "new"`, `isNewInquiry: true`) if no open inquiry exists **or** if `event.referral` introduces a new non-empty `ad_id`/`campaign_tag` differing from the open inquiry's `ad_id`/`campaign_tag`; otherwise reuse the open inquiry and update `last_inbound_at`.
    5. Insert into `messages` (`direction: "in"`, `sender_role: "customer"`, `external_message_id: event.message_id`).
    6. If `event.media?.type === "image" || event.media?.type === "document"`, insert a `tasks` row (`kind: "media_review"`, `owner_type: "human"`).
    7. Mark `webhook_events` row `status: "processed"`, `processed_at: new Date()`.
  - `transitionInquiryStatus`: runs inside `db.transaction`; locks/reads inquiry (`FOR UPDATE`), throws `InquiryNotFoundError` if missing, updates `status` + `updated_at`, appends `inquiry_status_audit_logs` row atomically.
  - `setInquiryBotPaused`: updates `bot_paused` inside `db.transaction`; returns `shouldConsolidateMemory: prevPaused === true && input.paused === false`.

- [ ] **Step 1: Add `"@travel-os/db": "workspace:*"` dependency to `packages/core/package.json` and run `pnpm install`**

- [ ] **Step 2: Write failing integration tests `packages/core/tests/inquiry-intake.integration.test.ts` and `packages/core/tests/inquiry-status.integration.test.ts`**

  Cover all Review Focus assertions against the `pgvector/pgvector:pg16` test DB (cleaning tables in `beforeEach`):
  1. Initial Telegram `/start ad_goa_students_may` creates 1 row each in `webhook_events`, `travelers`, `traveler_profiles`, `trip_inquiries` (`campaign_tag: "ad_goa_students_may"`, `status: "new"`), and `messages`.
  2. Sequential AND concurrent (`Promise.all([ingestInboundMessage(db, e), ingestInboundMessage(db, e)])`) replays return `{ deduplicated: true }` for the duplicate and leave table counts at 1.
  3. Regular follow-up message attaches to the same open inquiry (`isNewInquiry: false`).
  4. New message with a new `referral.campaign_tag` (and separately, a message after the prior inquiry is `won`) creates a second `trip_inquiries` row (`isNewInquiry: true`) without altering the first inquiry's `status` or `campaign_tag`.
  5. Inbound `media: { type: "image", ... }` creates a `media_review` task.
  6. Telegram traveler sharing `phone_e164` already owned by another traveler does not throw; leaves phone null on the second traveler and opens a `human_action` task.
  7. `transitionInquiryStatus` updates status + writes matching `inquiry_status_audit_logs` row; unknown inquiry ID throws `InquiryNotFoundError` with zero audit rows added; `setInquiryBotPaused(false)` returns `shouldConsolidateMemory: true` only when transitioning from `true → false`; `isTripDraftQualified` matches spec rule.

- [ ] **Step 3: Run integration tests to verify they fail**

Run: `pnpm vitest run -c vitest.integration.config.ts packages/core/tests/`
Expected: FAIL.

- [ ] **Step 4: Implement `phone.ts`, `inquiry-intake.ts`, `inquiry-status.ts`, and `packages/core/src/index.ts`**

- [ ] **Step 5: Run full unit suite, integration suite, and typecheck**

Run: `pnpm test && pnpm test:integration && pnpm typecheck`
Expected: PASS (all unit tests, all DB + core integration tests, zero TS errors).

- [ ] **Step 6: Stop test container check not required (or verify clean tree), audit (`code-auditor`), and commit**

```bash
git add packages/core/ pnpm-lock.yaml
git commit -m "feat(core): add idempotent inbound intake and transactional status services"
```

---

## Self-Review Checklist

- **Spec §11 Slice 1 coverage:**
  - `pnpm` workspace + `tsconfig.base.json` (`strict: true`) + `.env.example` → Task 1
  - Full normalized Drizzle schema (`travelers` + `trip_inquiries` split, 18 tables) + `pgvector` HNSW + `pg-boss` smoke test → Task 2
  - Normalized webhook contracts & HMAC signing → Task 3
  - Pricing & Margin Engine (gross margin, GST mode, occupancy/season rules) → Task 4
  - AES-256-GCM vault crypto & V1 `read_only` lock → Task 5
  - Idempotent intake & transactional status audit logs + Vitest suite → Task 6
- **All 5 Review Focus items** have explicit test assertions in Tasks 3, 4, 5, and 6.
- **Type & table consistency:** All names match spec §5, §6, §8, and §9 verbatim.
- **Ponytail check:** Zero app UI, zero AI SDK, zero browser sandbox, zero n8n JSON prematurely added in Slice 1.
