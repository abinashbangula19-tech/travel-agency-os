---
name: software-dev
description: Implement features for Travel Agency Full OS in small vertical slices with strict TypeScript, shared services, Zod validation, and automated tests.
---

# Software Development Workflow

Use this skill whenever implementing or modifying features, API routes, Drizzle schemas, n8n webhook handlers, or MCP tools in this repository.

## Development Rules

1. **Small Vertical Slices**
   - Deliver end-to-end increments (schema -> shared service -> API/MCP surface -> tests) rather than wide unfinished layers.
   - Keep each slice independently testable, reviewable, and deployable.

2. **Strict TypeScript (No `any`)**
   - Enforce `strict: true` across the monorepo.
   - Never use `any`; use `unknown` plus runtime narrowing/Zod parsing or explicit domain types instead.
   - Prefer shared inferred types (`z.infer<typeof Schema>`) over duplicated hand-written interfaces.

3. **Shared Service Modules**
   - Place all CRM and domain business logic in reusable service modules (e.g., `packages/core` or `src/services`).
   - Keep Next.js App Router route handlers and `@modelcontextprotocol/sdk` MCP tools thin—both must delegate to the same service functions rather than duplicating queries or rules.
   - Enforce deterministic workflows and lead-intake idempotency inside the service layer.

4. **End-to-End Zod Validation**
   - Define explicit Zod schemas for every API request/response, webhook payload, and MCP tool input/output.
   - Validate all external inputs at the boundary before invoking services, and parse/validate MCP tool outputs before returning them to agents.
   - Return structured validation errors without leaking stack traces or internal schema details.

5. **Automated Testing**
   - Write automated tests for every CRM mutation (create, update, status transition, deduped intake) and every MCP tool (valid input, invalid input, permission/scope failure, and idempotent retry).
   - Keep unit/integration tests deterministic without hitting live LLM or third-party APIs.

6. **Configuration & Secrets Hygiene**
   - Never hardcode API keys, webhook secrets, database URLs, or tokens in source files, tests, or fixtures.
   - Whenever a new environment variable is introduced, document it in `.env.example` with a safe placeholder and validate required env vars at startup with Zod.

## Completion Checklist

- [ ] Vertical slice is complete, minimal, and free of `any`.
- [ ] Business logic lives in shared services reused by API routes and MCP tools.
- [ ] All API and MCP inputs/outputs have Zod schemas.
- [ ] Automated tests cover every new or changed CRM mutation and MCP tool.
- [ ] `.env.example` reflects all required environment variables; zero secrets hardcoded.
- [ ] Run the `code-auditor` skill before committing or opening a PR.
