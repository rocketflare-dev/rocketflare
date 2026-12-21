# The app's contracts (`packages/shared`, `@rocketflare/shared`, private)

The APP's zod contracts: the unit lists (`units.ts`), the contracts object built from them, the
composers, and each domain's contracts under `<domain>/`. The kit's own contracts are
`@rocketflare/kit-contracts` (its README says where a new kit contract goes).

## Adding

- **A job type, an agent, a flag or a subject of the app's own:** a unit slot, never an edit of a
  kit literal. A plugin declares it in its package's `./contracts` entry, a domain in
  `<domain>/index.ts`; the composer merges it in. A job also needs its handler, an agent its
  prompt, definition and server entry (`/rf-how-do-i`).
- **An agent that belongs to no domain:** its key in `CORE_AGENT_KEYS` and its schemas in
  `ai/example-agents.ts`, then its `CORE_AGENTS` entry (`apps/web/src/api/services/agents/registry.ts`).

## Rules

- **Names**: `<thing>Schema` is a response or a record, `<thing>RequestSchema` a body, `<thing>QuerySchema` a
  query. The type beside it is `z.infer`, never written by hand. A timestamp is `z.coerce.date()`; a
  nullable column is `.nullable()`, not `.optional()`.
- A role a person may be given is `assignableRoleSchema`; a role a person may hold is `heldRoleSchema`, which
  also parses `support` and a role the app has dropped.
- Imports: `zod`, sibling files, `@rocketflare/kit-contracts/*`, type-only `@casl/ability`. NEVER
  `apps/web` or `apps/cli`: this package bundles into the browser and the CLI
  (`packages/kit-testkit/checks/config/shared-imports.test.ts` checks every rule here).
- **`plugins/**`, and a domain's `<domain>/**`, never import a composer (`ai/agents.ts`, `jobs.ts`,
  `permissions.ts`, `features.ts`, `realtime.ts`) AT RUNTIME.** Each reads the unit lists, so the import closes a
  cycle, and zod modules in a cycle crash at module evaluation, not at compile time. A
  whole-declaration `import type { X } from` is fine (erased); `import { type X } from` is not
  (whether the empty import survives is the bundler's choice).
- **A unit's contract never imports a type derived from the unit list** (the registered unions,
  the composers' `JobType`, `AgentKey`, `Subjects`…): the unit tuple would refer to itself (TS2456,
  or the list collapsing to `any`). Use the plain contracts (`FeatureDefinition`, `JobVariant`, the
  `…BaseSchema`s).
- **Only the app side reaches the unit lists**: `units.ts`, `app.ts`, `contracts.ts`, the
  composers, `ai/agent-timeline.ts`, `ai/example-agents.ts` and `plugins/index.ts`; nothing else
  imports them, type-only included.
- No root barrel: import a subpath (`@rocketflare/shared/<module>`).
