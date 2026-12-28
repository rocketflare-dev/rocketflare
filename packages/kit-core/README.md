# @rocketflare/kit-core

The multi-tenant server foundation: database, HTTP, identity, the organisation, permissions, jobs and
cron, events, email, files, observability and the `Platform` interface.

**Not here:** wire shapes (`kit-contracts`); models, prompts, knowledge and chat (`kit-ai`); agent runs,
budgets and the audit record (`kit-agents`); Cloudflare's side of `Platform`
(`kit-platform-cloudflare`); what a domain or a plugin is handed (`kit-sdk`).

## Where it sits

Imports: `@rocketflare/kit-contracts`.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the standard files: unit, config, schema, relations |
| `activity/` | the organisation's activity log: the writer |
| `admin/` | the global admin console, the one cross-tenant surface |
| `config/` | the config builder every package declares its slice with, the config type registry, the var readers |
| `crypto/` | ids, random tokens, one-way hashes and the canonical JSON they hash |
| `db/` | the database client, tenant scoping, row-level security, the column helpers every table uses, the SQL supplements |
| `email/` | outbound transactional email and its outbox, the inbound email dispatcher, recipient addresses |
| `events/` | plugin events: the registry, emit, subscribers and delivery |
| `features/` | feature flags: the one check a gate makes, where a flag comes from, the stored half |
| `files/` | stored files and uploads: the files index, reading and deleting a file as a person, upload targets, the storage service |
| `home/` | the signed-in Home: the summary that gathers each unit’s sections |
| `http/` | the HTTP layer: router, route helpers, validation, pagination, typed errors, the Hono types |
| `http/middleware/` | every middleware, one file each, mounted in the order api/index.ts gives |
| `identity/` | who a person is and how they prove it: admission, profile, users |
| `identity/sign-in/` | the sign-in flows: magic link, OAuth/OIDC, dev and CLI login, SSO policy, an external person's link to a public site |
| `identity/sessions/` | cookie sessions and the session actions |
| `identity/api-keys/` | tenant API keys: verification and administration |
| `identity/providers/` | the OAuth/OIDC provider registry and linked provider identities |
| `identity/idp/` | IdP-managed tenancy and the identity events webhook |
| `jobs/` | the queue and cron: producer, consumer, the cron dispatcher, per-tenant tasks, who a job acts for |
| `notifications/` | in-app notifications |
| `observability/` | tracing, OTLP export, the span store, the logger |
| `org/` | the organisation's structure: the tenant, members, invitations, groups, domain grants and settings |
| `permissions/` | the role matrix and abilities, actors, and row visibility as SQL |
| `platform/` | the Platform interface the runtime implements, and what the host provides |
| `realtime/` | realtime nudges and the WebSocket router |
| `search/` | the search box: every unit’s `searchLists` asked at once, and matching a name |
| `testing/` | neutral platform fakes other packages’ tests build on |
| `units/` | what kit-core reads from a unit, and the unit hooks |

A folder's tables are in its `tables/`, its kit-internal modules in its `internal/`.

## How it works

Area guides, loaded with their files:

- `src/http/middleware/README.md`: the middleware order, and adding one
- `src/permissions/README.md`: the role matrix, actors, conditions, row visibility, adding a subject
- `src/db/README.md`: views, the driver seam, row-level security, adding a kit table
  (`src/db/TABLES.md` lists every kit table)
- `src/jobs/README.md`: job types, the handler contract, cron

**A service's shape.** A plain function, `(db, cfg, logger, …args)`.

- Type `db` and `cfg` by the package's own view and config slice (`KitDatabase`, `CoreConfig`). Hand
  them to app or plugin code with `asAppDatabase` / `asAppConfig`, never a cast
- **A capability is a parameter, never a binding read inside**: `jobs`, `storage`, `locks`,
  `rateLimiter`, `mailer`, `realtime`, each the platform's member and never the whole `Platform`. A
  caller with a platform passes `mailer` to `sendEmail`, or the mail is only logged
- **The unit list and the contracts travel as one value**, `HostSlice<K>`, `K` naming the contract parts read:
  two parameters could come from two compositions. A route passes `hostOf(c)`; a job, cron or plugin context
  already is one. A function that needs one list takes `unitsOf(c)` or `contractsOf(c)`
- A unit hook that is part of an operation (`onTenantSuspended`, `onMembershipEnded`, `onExternalMemberAdmitted`, `beforeMembershipEnded`) runs
  with no try/catch; `beforeMembershipEnded` runs before the transaction, on `db`, because it makes
  network calls and no transaction stays open across one. Every other hook is best-effort. A hook that runs after the commit is handed
  `afterCommitFor(unit, after)`, so its jobs carry the unit's stamp and not the acting person's

**Entry points a route calls** take `{ db, tenantId, auth, … }`, never the Hono context.

- Assert the ability first, then `requireUuid` on the raw id, so 403 comes before 404. The plain helpers
  beneath assert nothing: a route never calls one
- `admin/admin-console.ts` asserts `assertGlobalAdmin(auth)` first in every function, and whatever is
  about the whole account asserts `assertAccountSession`, which refuses an API key
- Effects are arguments: `defer`, `realtime`, and `audit` (kit-agents' writer: kit-core never imports
  kit-agents), called with the transaction so a change and its record commit together
- Where a record's actor is asked for, pass `null` only where no
  actor exists yet, and say so at the call

**Deleting a tenant** proves the queue binding before the `DELETE`: what cannot be purged must fail while
the tenant still exists.

**Realtime.** `realtime/internal/realtime.ts` is the only caller of the hub. Nudge after the commit, with
ids only, and never await it on the response path. A new event type goes in the contracts' realtime
registry, with its query-key roots.

**Feature flags.** Read `auth.features` through `hasFeature`, never the ability.
`features/internal/resolve.ts` is the one place deployment flags and rollout combine. `featureBucket` is
a wire format: changing its hash, separator or modulus reshuffles every live rollout.

## Where a new thing goes

In the area whose noun it is about; an app's own thing goes in the app.

- **A table:** `src/db/README.md`, "Adding a kit table"
- **A service function:** its concept's module. **A job:** `src/jobs/README.md`, "Adding a job type"
- **A route:** the app's `apps/web/src/api/routes/`, or a domain. A router mounted whole ends in
  `-router` and lives in its area
- **A config key:** `config.ts` of the lowest package that reads it
- **A middleware:** `src/http/middleware/README.md`, "Adding one"
- **A permission subject:** `src/permissions/README.md`, "Adding a subject"
- **A platform capability:** a member of `Platform` (`src/platform/types.ts`), implemented in
  `kit-platform-cloudflare` and faked in `src/testing/`

## Rules you must not break

- Cross-tenant SQL lives only in `admin/` and the pre-tenant sign-in paths
- **A security check never lives only in a route**: an app may rewrite the route. A role rule asks the
  matrix, never a role name
- Only `src/db/client.ts` knows the driver
- Nothing here reads `process.env`, imports `node:*` or names a Cloudflare type
- **Nothing reads the unit list while its module loads**: take it as an argument
- Errors are thrown (`src/http/errors.ts`); `error-handler.ts` alone turns them into responses

The app's `apps/web/package.json` names the driver versions the Worker bundles. Pin one with a pnpm
override: two versions give `drizzle-orm` two copies.

## Testing it

Tests run over the test kit's fixture app: import the fixture as `@kit-app/<module>`, this package by a
relative path, another package by name, never `@/…`.

- In the kit: `pnpm test api packages/kit-core/tests/api/members.test.ts`
- In an app that edited this package: `pnpm test --kit kit-core`
