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

A run's settle is now the kit event `kit.agent-run.settled`, so a trigger starts a follow-up as the same person; runs may name their record (`subject`), nudged on each state change; agents get `ctx.nudge`.

- `agent_runs` gains `subject_type` and `subject_id` (both nullable) and the partial index `agent_runs_tenant_subject_idx` on `(tenant_id, subject_type, subject_id)`. A run started without a subject behaves exactly as before.
- `subject.type` is a unit entity name, `<unit id>:<name>` (`UNIT_ENTITY_RE`, `unitEntityProblem` in `packages/shared/src/kit/realtime.ts`, the same rule a unit's query-key roots follow); `subject.id` is opaque, at most `RUN_SUBJECT_ID_MAX` (200). `runSubjectSchema` and `parseRunSubject` are in `packages/shared/src/kit/agents.ts`.
- Set by `POST /api/agents/runs` (`subject`), `rocketflare agents run --subject <type>:<id>` (refused with `--batch`), `startAgentRun({ subject })` and `enqueueRun({ subject })`; `ctx.spawn` children inherit it. Returned on every run (`agentRunSchema.subject`, optional so an older server still parses), listed by `?subjectType=&subjectId=` (and `rocketflare agents runs list --subject <type>[:<id>]`) through the run visibility rule.
- Each state change of a run with a subject sends one `entity.changed { entity: type, id }` to the run's admins and its requester while they may see it, never the tenant (`services/agents/subject.ts`, `nudgeAudience` in `services/realtime.ts`).
- A subject locks nothing: one active run per record is `concurrencyKey: '<type>:<id>'`.
- `AgentContext` (and the plugin `AgentCtx`) gains `subject` and `nudge(entity, id?)`; `nudge` throws for an entity outside the run's unit.
- The example sales domain's qualify agent nudges the lead it scores.
- **A run's settle is announced** as `kit.agent-run.settled` (`KIT_RUN_SETTLED_EVENT`, `runSettledPayloadSchema`: identifiers only, never input, output or error) by the Workflow's `finish` step, or by `claim` for a run cancelled while queued. Once per run (key `run:<id>`), never failing the run (`services/agents/settled.ts`). Heard by the kit's subscribers, the run's unit and units that `dependsOn` it; nobody → no event row.
- An agent trigger on it is a **follow-up**: it starts as the settled run's requester, about its subject (or `trigger.subject(payload)`), refused as that person's own start would be (403 not a member or may not start runs, 404 `domain_unavailable`), once per settle, and stops at `RUN_FOLLOW_UP_MAX_DEPTH` (8). `AgentEventTrigger` gains an optional `subject(payload)` for any event.
- Only the kit emits a `kit.` event: `emitEvent` refuses one (400 `event_unknown`), and `Emit` / `TenantEmit` take a plugin's event names only (`PluginEventName`). `EventSubscriber` gains `owner`.
- `runAgentRun` takes a required `units`; `createAgentRunWorkflow(host)` takes an `EnvHost & CoreHost` and passes `host.units`.
- The example sales domain gains a follow-up agent, `example-sales.lead-follow-up`, triggered when a qualify run about a lead succeeds; it asks a person before scheduling a call (an approval park).

## How to apply

- Take the kit's `packages/shared/src/kit/realtime.ts`, `packages/shared/src/realtime.ts`, `packages/shared/src/kit/agents.ts`, `packages/shared/src/ai/agents.ts` and `packages/shared/src/plugins/api.ts`.
- Take the kit's `packages/kit-agents/src/runs/tables/agent-runs.ts`, then run `pnpm db:generate` and `pnpm db:migrate` (a copy generates its own migration; never copy the kit's numbered file).
- Take the kit's `packages/kit-agents/src/runs/internal/subject.ts` (new) and its changes to `runs.ts`, `run-reads.ts`, `run-actions.ts`, `runtime.ts`, `children.ts`, `definition.ts`, `replay.ts` and `hitl.ts` (`runAdmins` is exported) in that folder, plus `packages/kit-core/src/realtime/internal/realtime.ts`, `packages/kit-sdk/src/ai.ts` and `packages/kit-sdk/src/agent-runs.ts`.
- A copy that rewrote `apps/web/src/api/routes/agents.ts` passes the request's `subject` on to `startRun`.
- Take the kit's `packages/kit-agents/src/runs/internal/settled.ts` (new), `triggers.ts`, and `apps/web/src/api/services/events/{registry,emit,subscribers,types}.ts`.
- Take the kit's `packages/kit-agents/src/runtime/internal/agent-run-body.ts` and `agent-run.ts`. A copy that calls `runAgentRun` itself passes `units` (its host's `units`, or `[]` to announce to nobody); one that calls `createAgentRunWorkflow` with its own host object adds `units` to it.
- Take the kit's `packages/kit-testkit/src/fixtures/plugins.ts` (`eventDeclarationIssues` accepts the kit's events).
- A copy whose own code emitted a name starting `kit.` renames it into its unit's namespace: such an emit is now refused.
- Take the kit's `packages/kit-cli/src/commands/agents.ts` and the two `--subject` options in `apps/cli/src/cli.ts`.
- A copy that kept the example sales domain takes `apps/web/src/example-sales/` (`server/qualify-agent.ts`, `server/lead-follow-up-agent.ts`, `index.ts`), `packages/shared/src/example-sales/index.ts` and `apps/web/tests/example-sales/`.
- Take the kit's `packages/kit-testkit/src/internal/agent-runs.ts` and `packages/kit-testkit/src/fixtures/plugins.ts` (the query-key root check now reads `unitEntityProblem`).

## Conflicts to expect

- `packages/kit-agents/src/runs/internal/runs.ts` → the `nudgeSubject` lines sit beside each `nudgeRun` → keep both the copy's edits and the kit's lines.
- A copy's own fixture that builds an `agent_runs` row by hand → it needs `subjectType: null, subjectId: null` → add them.
- A copy's test that drives `runAgentRun` directly, or builds a host for `createAgentRunWorkflow` → `units` is required → pass `host.units`.
- A copy's test pinning the subscriber list or the agent keys → the example sales follow-up adds `trigger:example-sales.lead-follow-up:0` and `example-sales.lead-follow-up` → add them.

## Verify

- `pnpm test api packages/kit-agents/tests/api/agent-run-subject.test.ts packages/kit-agents/tests/api/agent-run-settled.test.ts` passes.
- `pnpm test api apps/web/tests/example-sales/api/example-sales.test.ts` passes where the example is kept.
- `pnpm gate` passes.
