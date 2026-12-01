---
breaking: false
migrations:
  - "agent_runs.subject_type + subject_id (nullable) and agent_runs_tenant_subject_idx"
areas: [shared, api, cli, docs, plugins]
touches_surfaces: [example-sales]
requires_surfaces: []
manual: false
---

## What changed

Agent runs may name the record they are about (`subject`), stored, listed by and nudged on each state change, and an agent may nudge its own unit's entities with `ctx.nudge`.

- `agent_runs` gains `subject_type` and `subject_id` (both nullable) and the partial index `agent_runs_tenant_subject_idx` on `(tenant_id, subject_type, subject_id)`. A run started without a subject behaves exactly as before.
- `subject.type` is a unit entity name, `<unit id>:<name>` (`UNIT_ENTITY_RE`, `unitEntityProblem` in `packages/shared/src/kit/realtime.ts`, the same rule a unit's query-key roots follow); `subject.id` is opaque, at most `RUN_SUBJECT_ID_MAX` (200). `runSubjectSchema` and `parseRunSubject` are in `packages/shared/src/kit/agents.ts`.
- Set by `POST /api/agents/runs` (`subject`), `rocketflare agents run --subject <type>:<id>` (refused with `--batch`), `startAgentRun({ subject })` and `enqueueRun({ subject })`; `ctx.spawn` children inherit it. Returned on every run (`agentRunSchema.subject`, optional so an older server still parses), listed by `?subjectType=&subjectId=` (and `rocketflare agents runs list --subject <type>[:<id>]`) through the run visibility rule.
- Each state change of a run with a subject sends one `entity.changed { entity: type, id }` to the run's admins and its requester while they may see it, never the tenant (`services/agents/subject.ts`, `nudgeAudience` in `services/realtime.ts`).
- A subject locks nothing: one active run per record is `concurrencyKey: '<type>:<id>'`.
- `AgentContext` (and the plugin `AgentCtx`) gains `subject` and `nudge(entity, id?)`; `nudge` throws for an entity outside the run's unit.
- The example sales domain's qualify agent nudges the lead it scores.

## How to apply

- Take the kit's `packages/shared/src/kit/realtime.ts`, `packages/shared/src/realtime.ts`, `packages/shared/src/kit/agents.ts`, `packages/shared/src/ai/agents.ts` and `packages/shared/src/plugins/api.ts`.
- Take the kit's `apps/web/src/db/schema/agent-runs.ts`, then run `pnpm db:generate` and `pnpm db:migrate` (a copy generates its own migration; never copy the kit's numbered file).
- Take the kit's `apps/web/src/api/services/agents/subject.ts` (new) and its changes to `runs.ts`, `run-reads.ts`, `run-actions.ts`, `runtime.ts`, `children.ts`, `definition.ts`, `replay.ts` and `hitl.ts` (`runAdmins` is exported) in that folder, plus `apps/web/src/api/services/realtime.ts`, `apps/web/src/plugins/api/ai.ts` and `apps/web/src/plugins/api/agent-runs.ts`.
- A copy that rewrote `apps/web/src/api/routes/agents.ts` passes the request's `subject` on to `startRun`.
- Take the kit's `apps/cli/src/commands/agents.ts` and the two `--subject` options in `apps/cli/src/cli.ts`.
- A copy that kept the example sales domain takes `apps/web/src/example-sales/server/qualify-agent.ts` and its test.
- Take the kit's `apps/web/tests/helpers/agent-runs.ts` and `apps/web/tests/helpers/plugins.ts` (the query-key root check now reads `unitEntityProblem`).

## Conflicts to expect

- `apps/web/src/api/services/agents/runs.ts` → the `nudgeSubject` lines sit beside each `nudgeRun` → keep both the copy's edits and the kit's lines.
- A copy's own fixture that builds an `agent_runs` row by hand → it needs `subjectType: null, subjectId: null` → add them.

## Verify

- `pnpm test api apps/web/tests/api/agent-run-subject.test.ts` passes.
- `pnpm test api apps/web/tests/example-sales/api/example-sales.test.ts` passes where the example is kept.
- `pnpm gate` passes.
