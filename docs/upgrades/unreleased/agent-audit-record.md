---
breaking: false
migrations:
  - "audit_events (0043: the agent audit record, one tenant table; no foreign key but the tenant's)"
areas: [api, config, db, shared, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Agent runs, decisions, tool calls, approvals and admin governance changes are now kept in an audit record for 190 days, exported as NDJSON from `GET /api/agents/audit/export` and `rocketflare agents audit export|list`.

- New table `audit_events`, written by `services/agents/audit.ts`: `run.settled` (status, requester, timing, input digest, spend), `decision.made` (inputs hash, questions hash, answers, model), `tool.called` (tool, `egress`, argument and result digests, outcome, approver), `approval.settled`, and the admin changes `domain_settings.changed`, `domain_grant.set|removed`, `budget_override.set|removed`. `autonomy.changed` and `run.refused` are reserved types nothing writes yet.
- Tool arguments and results are SHA-256 digests. `AGENT_AUDIT_FULL_ARGS=true` (optional, default `false`) also keeps the arguments, with secrets redacted.
- `AGENT_AUDIT_RETENTION_DAYS` (optional, default 190) sets how long the record is kept. The nightly `pruneAuditEvents` on the `0 4 * * *` cron removes older rows. The record does not reference runs, users or turns, so it outlives the 30-day transcript prune, the run row and the account. Deleting the tenant removes it.
- No audit write goes through `waitUntil`. A tool call is recorded before its handler runs, and a call whose row cannot be written does not run. A run settle, an answered or expired ask, and a domain or budget change commit in one transaction with their audit row.
- The runtime records every tool on `ctx.tools`, and every tool a `runToolLoop` with `journal: ctx.journal` runs, through the new optional `ToolLoopJournal.auditTools`. A tool is recorded once even when both apply.
- `ToolApproval` gains `approvedByUserId`, which `approvalsForRun` fills from the ask's `resolvedByUserId`.
- `GET /api/agents/audit/export?from&to&type&runId&limit` is for organisation admins. It streams NDJSON oldest first, one event per line, ending with `{ "end": true, "count": n }`. With `limit` it returns the newest events instead. The contract is `@rocketflare/shared/ai/audit`.
- CLI: `rocketflare agents audit export [--from] [--to] [--type] [--run] [--out <file>]` writes NDJSON (the file is mode `0600`) and exits 1 when the trailer is missing. `agents audit list [--limit]` prints the newest events as a table, or with `--json`. `ApiClient.getLines` and `Output.line` are new.

## How to apply

- Add `apps/web/src/db/schema/audit-events.ts`, export it from `db/schema/index.ts`, and add the kit's `0043_kit-audit-record.sql` (or run `pnpm db:generate`).
- Take these new files as they are: `packages/shared/src/ai/audit.ts`, `apps/web/src/api/services/agents/audit.ts`, `apps/web/src/api/routes/agents-audit.ts`, `apps/cli/src/commands/agents-audit.ts`, `apps/web/tests/api/agent-audit.test.ts` and `apps/cli/tests/agents-audit.test.ts`.
- Add `AGENT_AUDIT_RETENTION_DAYS: optionalPositiveInt(190)` and `AGENT_AUDIT_FULL_ARGS: optionalBoolean(false)` to `apps/web/src/config.ts`.
- Take the kit's version of each changed core file you have not edited: `api/services/agents/runs.ts`, `interrupts.ts`, `decisions.ts`, `runtime.ts` and `fanout.ts`, `api/services/ai/agent-loop.ts`, `api/routes/agents.ts`, `domain-grants.ts` and `budget-overrides.ts`, `api/scheduled.ts`, `apps/cli/src/api.ts`, `cli.ts` and `utils/output.ts`.
- In `apps/web/tests/config/unscoped-allowlist.test.ts`, extend the `src/api/scheduled.ts` entry to name `runPruneAuditEvents`.
- In `apps/web/tests/api/agent-interrupts.test.ts`, add `approvedByUserId: user.id` to the `approvalsForRun` expectation.
- If your app writes its own governance changes, such as grants of its own or settings that change what an agent may do, record them with `recordAudit(tx, …)` inside the same transaction as the change.

## Conflicts to expect

- `apps/web/src/api/services/agents/runtime.ts` → `tools:` is now wrapped in `auditedTools(…, toolAudit)` and `journal` gains `auditTools` → keep your own tool list inside the wrapper.
- `apps/web/src/api/routes/domain-grants.ts`, `budget-overrides.ts` → each write now runs in `db.transaction` with `recordAudit` → keep your edits inside the transaction.

## Verify

- `pnpm test api apps/web/tests/api/agent-audit.test.ts` passes.
- `pnpm --filter @rocketflare/cli test` passes.
- `pnpm gate` passes.
