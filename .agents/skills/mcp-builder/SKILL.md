---
name: mcp-builder
description: Build and test TypeScript CRM MCP servers with @modelcontextprotocol/sdk using strict Zod schemas, pagination, structured errors, and evaluations.
---

# MCP Builder (TypeScript `@modelcontextprotocol/sdk`)

Use this skill when creating or extending MCP tools, servers, or transports for Travel Agency Full OS. Core patterns are adapted from Anthropic's `mcp-builder` best practices for strict TypeScript and `@modelcontextprotocol/sdk`.

## Architecture & Naming

- **Server naming**: Use kebab-case `{service}-mcp-server` (e.g., `travel-crm-mcp-server`).
- **Action-oriented tool names**: Use `snake_case` with a service prefix and leading verb: `{service}_{verb}_{resource}` (e.g., `crm_list_leads`, `crm_create_lead`, `crm_update_lead_status`). Never expose generic or raw-SQL tools.
- **Thin handlers**: Register tools via `server.registerTool(...)` (never deprecated `server.tool()` or manual request handlers) and delegate all business logic to shared service modules.
- **Transport hygiene**: Use Streamable HTTP (stateless JSON, `Origin` check, bearer/API-key auth) for remote deployments and `stdio` for local CLI use (log to `stderr` only—never `stdout`).

## Strict Zod Schemas & Annotations

- Define explicit Zod `inputSchema` and `outputSchema` for every tool; add `.describe(...)` hints and tight constraints (`.min()`, `.max()`, enums, UUIDs) on every field.
- Return both human-readable `content: [{ type: "text", text }]` and typed `structuredContent` matching `outputSchema`.
- Declare accurate MCP tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and enforce least-privilege scopes in code (never rely on annotations for security).

## Pagination on List Tools

- Every list or search tool must accept bounded `limit` (default `20`, max `50`) plus `cursor` or `offset`, plus optional filters (e.g., `status`, `source`).
- Return consistent pagination metadata: `{ items, count, total_count, has_more, next_cursor | next_offset }`. Never load unbounded tables into context.

## Structured Actionable Errors

- Catch domain and validation errors inside the tool handler and return `{ isError: true, content: [{ type: "text", text }] }` with a stable error code, clear cause, and concrete next step (e.g., `"LEAD_NOT_FOUND: No lead with id X. Call crm_list_leads to locate valid IDs."`).
- Never leak stack traces, SQL errors, or internal secrets in tool responses.

## Evaluation Checklist

Before finishing any MCP tool or server change:
- [ ] All tools use `crm_{verb}_{resource}` naming, `server.registerTool`, and shared services.
- [ ] Every tool defines strict Zod `inputSchema` + `outputSchema` and accurate annotations.
- [ ] All list/search tools enforce bounded `limit` and return pagination metadata.
- [ ] Error paths return `isError: true` with actionable guidance and zero leaked internals.
- [ ] Automated tests cover valid calls, Zod validation failures, scope denials, and idempotent retries.
- [ ] Verified with `npm run build` and `npx @modelcontextprotocol/inspector` plus at least 5 read-only end-to-end QA evaluation scenarios.
