/**
 * kit-agents' schema slice: runs and their journal, feedback, the audit record and budget
 * overrides. A kit-agents file imports its tables from here and lower packages' from `./ai` and
 * `@rocketflare/kit-core/schema`, never from the app's barrel. Its `many()` fields on `users` and
 * `tenants`, and the `agentRun` side of `ai_usage`, are `./relations.ts`.
 * `@rocketflare/kit-core/schema` explains the layout.
 */

export * from './budgets/tables/budget-overrides'
export * from './evals/tables/ai-feedback'
export * from './governance/tables/audit-events'
export * from './interrupts/tables/agent-run-interrupts'
export * from './runs/tables/agent-run-artifacts'
export * from './runs/tables/agent-run-events'
export * from './runs/tables/agent-runs'
export * from './runtime/tables/agent-run-decisions'
export * from './runtime/tables/agent-run-effects'
export * from './runtime/tables/agent-run-turns'
// SQL the table files cannot declare; `pnpm db:migrate` applies it after the migrations.
export * from './supplements'
