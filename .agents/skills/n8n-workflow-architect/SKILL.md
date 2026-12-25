---
name: n8n-workflow-architect
description: Design and version deterministic n8n JSON workflows in /n8n/workflows/ with webhook verification, idempotency, dead-letter handling, and zero secret leaks.
---

# n8n Workflow Architect

Use this skill when creating, modifying, or reviewing n8n automation workflows under `/n8n/workflows/` for ad-lead ingestion, CRM sync, notifications, and follow-up timers.

## Versioning & File Hygiene

- Store every production workflow as formatted, git-tracked JSON in `/n8n/workflows/<domain>-<action>.json` (e.g., `lead-intake-meta.json`, `followup-reminder-dispatch.json`).
- Strip volatile export fields (`pinData`, execution logs, local instance IDs) before committing so diffs stay clean and reviewable.
- Document expected env vars and webhook paths in `/n8n/README.md` or `.env.example`.

## Mandatory Security & Reliability Controls

1. **Webhook Signature Validation**
   - Every public Webhook Trigger must immediately verify its HMAC signature or shared secret (using constant-time comparison in a Code/Crypto node) before parsing business payloads.
   - Reject unsigned or invalid requests with HTTP `401` and terminate execution immediately.

2. **Idempotency Before CRM Writes**
   - Derive a deterministic idempotency key from `(source, external_lead_id)` or webhook delivery ID before calling any CRM endpoint.
   - Send the key via `Idempotency-Key` header (or deduplication lookup) so ad-platform retries never create duplicate leads or trigger duplicate follow-ups.

3. **Retry & Dead-Letter Handling**
   - Configure bounded exponential backoff retries (e.g., max 3–5 attempts, explicit timeouts) on every HTTP Request node.
   - Attach an Error Workflow or dedicated error branch that records failed payloads, error reason, and workflow execution ID into a dead-letter store/alert channel without losing lead data.

4. **Zero Hardcoded Credentials**
   - Never commit API keys, bearer tokens, webhook secrets, database URLs, or personal PII in workflow JSON.
   - Reference n8n Credential IDs/names or `{{$env.VAR_NAME}}` placeholders only, and list all variables in `.env.example`.

5. **Zero LLM Nodes for Deterministic Work**
   - Never add AI/LLM nodes for webhook parsing, field mapping, deduplication, status transitions, scheduling, or template formatting.
   - Use built-in Switch, Set, Code, HTTP Request, and Schedule nodes; route to AI agents only after deterministic intake and qualification gates require it.

## Review Checklist

- [ ] JSON saved under `/n8n/workflows/` with clean diff and no `pinData`/PII.
- [ ] First node after Webhook Trigger validates signature/secret and returns `401` on failure.
- [ ] Idempotency key is propagated before every CRM write.
- [ ] Bounded retries, timeouts, and dead-letter error handling are wired.
- [ ] Zero hardcoded secrets and zero LLM nodes used for deterministic routing or formatting.
