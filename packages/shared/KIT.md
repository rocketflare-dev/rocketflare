# The app's contracts (`packages/shared`, `@rocketflare/shared`, private)

Zod schemas and inferred types used by both the API and the UI (and the CLI). Contracts first: a
new or changed API surface starts with its schema, then the route `validate()`s with it, then the
UI parses the response with the same schema.

The kit's own contracts are the sealed package `@rocketflare/kit-contracts`
(`packages/kit-contracts/README.md`: its naming rules, the generic halves in `registry/`, the
route contracts, every module by area, where a new kit contract goes). This package holds the
APP's side, and the stubs.

## What is here

- **The unit lists.** `units.ts` builds `CONTRACT_UNITS` = the example agents' unit
  (`ai/example-agents.ts`, where `CORE_AGENT_KEYS` and the example agents' input and output
  schemas live) + `SHARED_UNITS` (the plugins, then the app's domains from `app.ts`), and registers
  it once: `declare module '@rocketflare/kit-contracts/registry/registry' { interface KitRegistry
  { units: typeof CONTRACT_UNITS } }` (augment the module that declares the interface; a re-export
  is TS2664).
- **One contracts object.** `units.ts` builds it once as `contracts`
  (`buildKitContracts(CONTRACT_UNITS, APP_ROLES)`, beside the tuple: `contracts.ts` importing `units.ts` while
  `units.ts` imported it would be a cycle); `contracts.ts` publishes it as
  `@rocketflare/shared/contracts`, not in the `index.ts` barrel. The server hands it to kit code as
  `kit.contracts`, and the UI through `createKitUi({ contracts })` in `apps/web/src/ui/kit.ts`.
- **The five composers**: `ai/agents.ts`, `jobs.ts`, `permissions.ts`, `features.ts`,
  `realtime.ts`. Each destructures its set from `contracts` and exports the names it always did
  (`AGENT_KEYS`, `JOB_VARIANTS`, `jobInputSchema`, `jobEnvelopeSchema`, `FEATURE_FLAGS`,
  `REALTIME_INVALIDATIONS`, `invalidationsFor`…); their closed types are `…From<typeof
  CONTRACT_UNITS>`, so `JobType` here and the registered `JobType` in
  `@rocketflare/kit-contracts/registry/jobs` are one type. They hold no logic: every builder,
  generic schema and registered type is in kit-contracts' `registry/`. `ai/agent-timeline.ts` and
  the two barrels (`index.ts`, `ai/index.ts`) only re-export.
- **Plugins' and domains' contracts.** `plugins/index.ts` is the `SHARED_PLUGINS` barrel (one line
  per installed plugin, written by `pnpm plugin add`); `plugins/<id>/index.ts` is a plugin's ONE
  published shared surface (nothing outside the plugin imports a deeper path;
  `apps/web/tests/config/plugins.test.ts` is the check). A domain's contracts are `<domain>/` here
  (`example-hr/`, `example-sales/`), listed in `app.ts`.
- **Stubs.** Every other file under `src/` is one line, `export * from
  '@rocketflare/kit-contracts/<module>'`, at the path the module had before it moved into the kit
  package. They exist for published plugins built against an older kit, which import
  `@rocketflare/shared/<module>`; they go once each plugin has its next major. New code, the app's
  included, imports `@rocketflare/kit-contracts/<module>` by name.

## Adding

- **A job type, an agent, a flag or a subject of the app's own:** each is a unit slot, never an
  edit of a kit literal. A plugin declares `SharedPlugin.jobs` / `agentKeys` / `features` /
  `subjects` in `plugins/<id>/index.ts`; a domain in `<domain>/index.ts`. The composer merges it
  in. A job also needs its handler (`ServerPlugin.jobHandlers`, or the domain's), an agent its
  prompt, definition and server entry (`docs/ADAPTING.md` §3).
- **An example agent:** its key in `CORE_AGENT_KEYS` and its input and output schemas, both in
  `ai/example-agents.ts` (re-exported by `ai/agents.ts`), then its prompt, definition and
  `CORE_AGENTS` entry server-side (`apps/web/src/api/services/agents/registry.ts`).
- **A contract the kit should own:** not here; kit-contracts' README says where.

## Rules

- Imports: `zod`, sibling files, `@rocketflare/kit-contracts/*`, and type-only `@casl/ability`.
  NEVER `apps/web/src/api`, `apps/web/src/db`, `apps/web/src/ui` or `apps/cli`: this package
  bundles into the browser and the CLI. `apps/web/tests/config/shared-imports.test.ts` is the
  check, for this package and for kit-contracts.
- **`plugins/**` never imports one of the five composers AT RUNTIME.** Each reads the plugin
  barrel to open a closed set, so a plugin module importing one back closes a cycle through
  `plugins/index.ts`, and two zod modules in a cycle crash at module evaluation, not at compile
  time. **A whole-declaration `import type { X } from` is fine**: it is erased before anything
  evaluates. A plugin's contract module needs neither: `@rocketflare/kit-contracts/plugins/api`
  re-exports `FeatureDefinition`, `SharedPlugin` and the pagination helpers. **`import { type X }
  from` is not**: eliding every specifier leaves an empty import clause, and whether that survives
  as a bare side-effect import is the bundler's decision. `shared-imports.test.ts` checks all
  three spellings.
- **A unit's contract never imports a type derived from the unit list** (the registered unions in
  kit-contracts' `registry/`, or the composers' `JobType`, `AgentKey`, `Subjects`…). The unit tuple
  would refer to itself (TS2456, or the list collapsing to `any`). Use the plain contracts
  (`FeatureDefinition`, `JobVariant`, the `…BaseSchema`s). `shared-imports.test.ts` checks plugin
  trees, domain trees and the example-agents unit.
- **Only the app side reaches the unit lists.** `units.ts`, `app.ts`, `contracts.ts`, the
  composers, `ai/agent-timeline.ts`, `ai/example-agents.ts` and the barrels are the app's; nothing
  else imports them, type-only included (`shared-imports.test.ts`).
- `index.ts` and `ai/index.ts` re-export every public module by name, never `export *`: a name
  joins them when it is exported to callers. Server code and UI import a subpath
  (`@rocketflare/shared/<module>`), never the barrel, so a bundle carries only what it reads.
