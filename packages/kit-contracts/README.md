# @rocketflare/kit-contracts

The wire shapes: zod schemas and their inferred types for every kit route, record, event and job, the
route contracts the kit's clients call, and the builders that turn an app's units into closed sets (agent
keys, job types, subjects, feature flags, realtime roots).

**Not here:** the app's own contracts and the composed sets (`packages/shared/KIT.md`), and any behaviour.

## Where it sits

Imports: no kit package. Only `zod`, type-only `@casl/ability` and, in `ai/agui.ts` alone,
`@ag-ui/core`.

There is no root export: import the module, so a bundle carries only what its code reads.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the envelope every response uses (errors, pagination, paths), and one file per smaller area: activity, admin, branding, budgets, files, home, notifications, uploads, mcp and its OAuth server (oauth) |
| `internal/` | the contract of `pnpm gate --list --json` |
| `registry/` | the generic halves the app composes: the type registry, the builders of the closed job, agent, feature, realtime, role and subject sets |
| `routes/` | one route contract per app router, named like the router (`routes/members` ↔ `api/routes/members.ts`) |
| `ai/` | the records of kit-ai and kit-agents: chat, AG-UI, models, knowledge, agents' asks, artifacts, audit, governance, evals |
| `org/` | the organisation's records: tenants, membership and invitations, tenant settings, groups, domain grants |
| `identity/` | who a person is and how they sign in: the session bootstrap, profile and preferences, API keys, access requests, linked providers, IdP events |
| `plugins/` | the plugin manifest types and the plugin API contracts |

## How it works

**Naming** is the app's contracts' too: `packages/shared/KIT.md`, "Rules".

**The closed sets (`registry/`).** Agent keys, job types, subjects, flags and realtime roots are the kit's
members plus every unit's. The generic half is here, and the app's composer calls it with its units.

- A contract that embeds a closed set is a builder's output, never a module importing a composer. Code that
  only carries a key takes the `…BaseSchema`
- `agentKeySchema` is a refined string, not an enum: an app may have no agent
- A role on an input is the app's `assignableRoleSchema`; on an output it is `heldRoleSchema`, which still
  parses a role the app has dropped
- An app registers its unit tuple once, by augmenting `registry/registry`, the module that declares
  `KitRegistry`; augmenting a re-export does not compile

**Route contracts (`routes/`).** `defineRoute` describes a route a kit client calls: method, path, who may
call it, its schemas, how it answers, its errors and cookies. The CLI and the UI call through it
(`callRoute`, `routeUrl`), and `pathOf` gives the path alone. Each binds existing schemas and never
defines one again. `errors` lists only what a caller branches on. Keep a module that needs `@ag-ui/core`,
and what the first page calls, in files of their own (`routes/agents-stream.ts`, `routes/session.ts`):
importing either would pull the rest into the start-up bundle.

## Where a new thing goes

- **A request or response:** the schema in its area's module, bound in `routes/<router>.ts`, then the
  route's `validate()`, then the UI and CLI. A client-called route also needs its conformance suite
  (`.claude/rules/kit/api.md`)
- **A job type:** a payload schema and one variant in `CORE_JOB_VARIANTS`, then its handler on the owning
  unit. A breaking payload change is a new type (`email.send.v2`)
- **An ask kind:** `AGENT_INTERRUPT_KINDS` and `agentInterruptSpecSchema`; the compiler names the rest, the
  UI's branch aside
- **An AI provider or model:** `packages/kit-ai/src/models/README.md`
- **A streamed event:** an AG-UI type in `kitAguiEventSchema`, which holds exactly what the server emits, or
  a `kit.` CUSTOM event. The UI drops a frame it cannot parse, so the server may lead
- **A realtime event:** its type and its roots in `CORE_REALTIME_INVALIDATIONS` (`registry/realtime.ts`)
- **A file scope:** `FILE_SCOPES`, the one list the table's column reads
- **A restrictable resource:** `visibility` and `groups` on its schema; server-side:
  `packages/kit-core/src/permissions/README.md`
- **An app's own job, agent, flag or subject:** its unit's slot, never a kit literal

## Rules you must not break

- **Only the four imports above**: this package is bundled into the browser, the Worker and the CLI. A fifth
  needs a written reason (root `KIT.md`, "Where code goes")
- **`registry/` never reaches the app**, type-only imports included. Take what is app-shaped as an argument
  or a type parameter
- **A unit's contract never imports a type derived from the unit list**: the tuple would refer to itself, or
  collapse to `any`. Use `FeatureDefinition`, `JobVariant` and the `…BaseSchema`s
- **Never switch exhaustively over a registered union in kit code.** It holds under one app's units and not
  another's: take a table keyed by it. No check catches this
- `ai/interrupts.ts` imports neither `@ag-ui/core` nor `registry/agents.ts`, which imports it: the cycle
  crashes at load, not at compile time
- **`featureBucket` is a wire format**: `packages/kit-core/README.md`, "Feature flags"
- A Workflow event type (`AGENT_RESUME_EVENT`) has no `.`: it is refused only once deployed
- **No schema carries a secret out**: `hasCredential`, never a key, and `apiKey` is write-only
- **`documentSchema` never carries text or vectors, and an artifact carries ids**, with its size caps here
- **Served inline and framable are different MIME lists (`files.ts`), and none of them ever takes SVG or
  HTML**, which run script on the app's origin
- A `groups` selection with nothing in it means owner and admins only (`isPrivateSelection`); never read it
  as "everyone"
- An unknown model's price is null, never a guess
- No product name in a code, a message or a token prefix

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test config packages/kit-contracts/tests` (in an app: `pnpm test --kit kit-contracts`)
- `pnpm --filter @rocketflare/kit-contracts typecheck`, which also compiles `registry/` with nothing
  registered and over a one-unit fixture. Its type tests stay outside `src/`, where an app's program
  never sees them
