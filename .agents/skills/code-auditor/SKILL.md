---
name: code-auditor
description: Audit staged or proposed changes across security, data integrity, cost guardrails, and quality gates before committing or opening a PR.
---

# Code Auditor

Run this skill before every commit or pull request. Inspect the full diff (`git diff` and `git diff --cached`, plus untracked files) and verify all four gates below. Any single `FAIL` blocks commit/PR until fixed and re-audited.

## Audit Gates

### 1. Security
- **No leaked secrets**: Verify zero hardcoded credentials, API keys, webhook secrets, or `.env` values; confirm new env vars exist in `.env.example` with safe placeholders.
- **Webhook signature verification**: Confirm every inbound ad/n8n webhook verifies its cryptographic signature/shared secret using timing-safe comparison before processing.
- **Input validation**: Confirm all API routes, webhooks, and MCP tool inputs/outputs are validated with Zod.
- **Least-privilege MCP scopes**: Confirm MCP tools expose only minimal, explicitly scoped CRM operations—never raw SQL execution or over-broad mutation tools.

### 2. Data Integrity
- **Safe transactions**: Multi-step CRM writes and status transitions execute inside database transactions with proper error handling.
- **Idempotency on lead intake**: Every ad/webhook intake path deduplicates retries via idempotency keys or unique constraints without creating duplicate leads.
- **Migration safety**: No destructive Drizzle schema changes (`DROP TABLE`, `DROP COLUMN`, narrowing types, or non-null additions without defaults/backfill) without an explicit, safe migration plan.

### 3. Cost & Token Guardrails
- **No unbounded agent loops**: Confirm every agent/orchestration loop has explicit iteration limits and exit conditions.
- **Strict token & retry caps**: Confirm LLM calls enforce `max_tokens` (or equivalent output limits), timeouts, and bounded retries with backoff.
- **Deterministic first**: Flag any LLM call used where deterministic code or n8n suffices (webhooks, timers, CRUD, formatting), or reasoning models invoked before lead qualification.

### 4. Quality
- Run the repository's typecheck, lint, and automated test suites (when configured) and verify all pass with zero errors and no new `any` usage.
- If the repository does not yet contain executable code or scripts for a check, note `N/A` in Details without skipping the other gates.

## Required Output Format

Always output a summary table citing exact `file:line` references for every finding (or `—` when clean), followed by an overall verdict (`PASS` only if all 4 gates pass):

| Gate | Status | Findings (`file:line`) |
| :--- | :---: | :--- |
| 1. Security | PASS / FAIL | `path/to/file.ts:42` — concise issue or `No issues found` |
| 2. Data Integrity | PASS / FAIL | `—` |
| 3. Cost & Token Guardrails | PASS / FAIL | `—` |
| 4. Quality | PASS / FAIL | Typecheck, lint, and test results |

**Verdict:** `PASS` (ready to commit/PR) or `FAIL` (must fix findings and re-run `code-auditor`).
