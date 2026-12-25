---
name: postgres-drizzle-crm
description: Design and evolve the Mini CRM PostgreSQL and Drizzle ORM schema with lead deduplication keys, pipeline indexes, transactional audit logs, and safe migrations.
---

# PostgreSQL + Drizzle CRM Schema & Data Rules

Use this skill whenever defining or modifying Drizzle ORM tables, indexes, queries, transactions, or SQL migrations for the Travel Agency Full OS Mini CRM.

## Schema Normalization & Types

- Keep core entities normalized into focused tables (`leads`, `lead_sources`, `inquiries`, `follow_ups`, `lead_status_audit_logs`, `webhook_events`) linked with explicit foreign keys and `timestamptz` (`withTimezone: true`) timestamps.
- Use PostgreSQL enums (`pgEnum`) or constrained lookup values for pipeline stages (`new`, `contacted`, `qualified`, `proposal_sent`, `won`, `lost`) and lead sources (`meta_ads`, `google_ads`, `whatsapp`, `web`, `referral`).
- Store phone numbers in normalized E.164 format (`phone_e164`) and emails lowercased/trimmed at the service boundary before writing.

## Deduplication & Idempotency Keys

- Enforce database-level uniqueness to guarantee idempotent ad-lead intake:
  - Composite unique index on `(source, external_lead_id)` where `external_lead_id IS NOT NULL`.
  - Unique or partial unique index on `phone_e164` (or `(source, phone_e164)` per business dedupe policy) to prevent duplicate contacts across retries.
  - Unique `idempotency_key` on `webhook_events` to short-circuit replayed webhook deliveries.
- Perform intake writes using `INSERT ... ON CONFLICT DO NOTHING / DO UPDATE` inside shared CRM services so retries return the existing lead cleanly.

## Required Indexes

- Add indexes on `leads(status, created_at)` for pipeline board and filtered list queries.
- Add partial/composite indexes on `leads(next_follow_up_at)` and `follow_ups(scheduled_at, status)` so deterministic reminder workers scan only due items.
- Index foreign keys on child tables (`lead_status_audit_logs(lead_id, created_at)`).

## Transactional Updates & Audit Logs

- Wrap every pipeline status transition and multi-table CRM mutation in `db.transaction(async (tx) => { ... })`.
- Atomically update the lead's `status` and `updated_at`, and append an immutable row to `lead_status_audit_logs` recording `lead_id`, `from_status`, `to_status`, `actor` (`system`, `mcp:<agent>`, or user ID), `reason`, and `created_at`.

## Migration Safety

- Generate versioned Drizzle migrations (`drizzle-kit generate`); never rely on `drizzle-kit push` in production.
- **No destructive migrations without explicit user approval**: never drop tables/columns, narrow column types, remove enum values, or add `NOT NULL` columns without safe defaults/backfill in a single step—use expand-and-contract migrations instead.

## Verification Checklist

- [ ] Schema uses normalized tables, `timestamptz`, and shared Drizzle types (no raw SQL in agents).
- [ ] Unique deduplication constraints cover `(source, external_lead_id)` and normalized phone/idempotency keys.
- [ ] Indexes exist on pipeline `status` and follow-up timestamps.
- [ ] Status transitions run inside `db.transaction` and write immutable audit-log rows.
- [ ] Migration diff contains zero unapproved destructive DDL.
