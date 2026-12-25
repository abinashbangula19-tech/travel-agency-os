# Travel Agency Full OS — Engineering Rules

Persistent foundation for the **Travel Agency Full OS**: Mini CRM, CRM MCP Server, Multi-Agent Ad-to-Lead System, and n8n integrations.

## Project Goal

Build a low-cost, high-conversion Travel Agency OS where ad leads enter cleanly, get qualified without burning LLM tokens, and sync with a Mini CRM via MCP and external tools via n8n webhooks.

## Default Tech Stack

- **Monorepo**: TypeScript (strict mode across all packages)
- **Mini CRM UI & API**: Next.js (App Router)
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (API routes, webhooks, and MCP tool schemas)
- **CRM MCP Server**: `@modelcontextprotocol/sdk`
- **External Integrations & Automation**: n8n webhooks

## Core Engineering & Cost Rules

1. **Deterministic first**: Use deterministic code and n8n for webhooks, timers, scheduling, CRM CRUD, state transitions, and formatting. Never use an LLM for deterministic plumbing.
2. **Tiered AI usage**: Route initial lead intake, classification, and FAQ handling to fast/cheap models. Invoke reasoning models only for qualified leads that justify the cost.
3. **Single source of truth**: AI agents must read and write CRM data exclusively through validated MCP tools with least-privilege permissions—never via raw SQL or direct database queries.
4. **Idempotency**: Every ad and webhook intake endpoint must deduplicate retries (e.g., idempotency keys or external lead IDs with database uniqueness constraints) to prevent duplicate leads.
5. **Mandatory Gate**: Always run the `code-auditor` skill (`.agents/skills/code-auditor/SKILL.md`) before committing or opening any pull request. Do not commit or open a PR if any gate fails.

## Workspace Skills

- `software-dev` (`.agents/skills/software-dev/SKILL.md`): Use when building or modifying features, services, schemas, API routes, or MCP tools.
- `code-auditor` (`.agents/skills/code-auditor/SKILL.md`): Mandatory pre-commit and pre-PR audit across Security, Data Integrity, Cost & Token Guardrails, and Quality.
