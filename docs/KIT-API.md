# The kit's API: what is public, who acts, and what conformance proves

Your app calls the kit through its exports, and the kit promises some of them more than others.
This page says which names you can rely on, how a name is retired, how every piece of work names
who it acts for, and which tests in your gate prove the kit's parts behave as their contracts say.
`docs/CONCEPTS.md` §21 is the short version; the plugin side of the same rules is §16 and
`docs/plugin-api.md`.

## 1. What is public

Every module the kit exports from sits in one of three tiers.

| Tier | Who may import it | What the kit promises |
|---|---|---|
| **public** | your app's own code, your domains, your plugins, and the kit itself | from 1.0.0, the name stays for the whole major; a change to its shape is declared in the release notes; it is retired only by deprecation (below) |
| **kit-internal** | only another part of the kit | nothing: every part of the kit ships together, so the kit changes it freely |
| **private** | only the module's own part of the kit | nothing |

A plugin and a domain are held to a narrower list than "public": the declared plugin entries
(`@rocketflare/kit-sdk/*`, `@rocketflare/kit-contracts/plugins/api`, the CLI's plugin entries
and `@testkit/*`), listed in `docs/plugin-api.md`.

**What happens when you import past what you may**:

- **From a domain**: the boundary check (`packages/kit-testkit/checks/config/units.test.ts`, in your gate)
  fails with `imports '…', a kit module that is not a declared entry` and a `replace with:` line
  naming the declared entry to use.
- **From a plugin**: `pnpm plugin check` fails the import, naming the declared entry to use.
- **From any other file of your app** (a route or page you edited, `src/kit.ts`, a test): a
  private module is not in its package's `exports`, so the import does not resolve. A
  kit-internal one (its path has `internal/`) resolves, and the boundary check prints a warning
  (`[units] … imports '…', a kit-internal module`; `pnpm plugin check` prints the same for a
  plugin) without failing the gate. Nothing promises it: a later release may rename or remove it
  without a deprecation, and the porting note for that release is your only warning. Use a public
  entry, copy the helper, or ask for the module to be made public.

**How the public set was chosen.** For 1.0.0 the public modules are the ones the kit's consumers
import (the app scaffold, its tests, the example domains, the reference plugin and every published
plugin) plus a short list kept public on purpose, each with its reason. Everything else is
kit-internal. Promoting a module later is free; taking one back is a removal, so the list below
holds modules real app code plainly needs before anything imports them.

| Kept public on purpose | Why |
|---|---|
| `@rocketflare/kit-contracts/routes/*` | the kit's HTTP API: an app's own page, CLI command or script that calls a kit route parses with its contract, and each route conformance suite is keyed by one |
| `@rocketflare/kit-core/observability/telemetry` | the seam for the app's own telemetry vendor (`platform.telemetry` in `src/kit.ts`, CONCEPTS §9) |
| `@rocketflare/kit-core/db/supplements` | a domain's SQL supplements (`sqlSupplements`: a view, a trigger, a function) beside its tables |
| `@rocketflare/kit-ui/navigation/nav-config`, `components/plugins/plugin-extensions`, `components/plugins/UnitSections`, `hooks/useNavigationEntries` | kit-sdk's UI entries (`ui-kit`, `ui-wiring`) re-export them to every plugin, and a published entry re-exports only public modules |

An app test that checks the app's own files against a kit rule reaches the rule through a public
test kit fixture, which re-exports only the names the test needs: `@testkit/fixtures/theme` (the
contrast pairs and the token fallbacks), `@testkit/fixtures/units` (the boundary check and the
unit rules) and `@testkit/fixtures/agent-runs` (the replay engine, beside the run steps).

**The names narrowed before 1.0.** Before 1.0.0 fixes the promise, the kit stopped exporting most
of the names nothing outside its own part imported (a name the kit's own files or tests import, or
a kept signature names, stayed). Public names per part of the kit, before the narrowing and just
after it, on the layout before the packages (one row per export of a public module, so a name two
modules export counts twice). The kit's export ledger counts this release's by package: each
`packages/kit-tools/ledger/<package>.json` row with `tier: public` is one public name, and it is regenerated
with every change, so it is never stale.

| Part | Public names before | Public names after |
|---|---|---|
| contracts (`@rocketflare/shared`) | 1429 | 1102 |
| core (auth, tenancy, members, middleware, services) | 689 | 648 |
| AI (inference, knowledge, chat) | 342 | 228 |
| agents | 199 | 139 |
| MCP | 38 | 34 |
| the Cloudflare platform (`packages/kit-platform-cloudflare/src`) | 27 | 20 |
| UI (`apps/web/src/ui`) | 650 | 566 |
| the plugin API (then `@/plugins/api` and siblings, now `@rocketflare/kit-sdk`) | 390 | 391 |
| CLI (`apps/cli/src`) | 136 | 111 |
| tools (`packages/kit-tools`) | 9 | 6 |
| test kit (`packages/kit-testkit`, `@testkit/*`) | 220 | 218 |
| eval kit (`packages/kit-evals`) | 95 | 95 |

If an import of yours stopped resolving after an upgrade, the release's porting notes list what
changed. Apply the first answer that fits:

1. **The note names a replacement.** Import that.
2. **The name was a re-export.** Import it from the module that declares it (the note names it).
3. **The name was a type alias of a schema or a contract.** Write `z.infer<typeof schema>`, or
   read the route contract's `response` or `body` type (`RouteResponse<typeof route>`), or type
   the value where you use it. Never `Parameters<typeof fn>`: it changes when the function does.
4. **The name was a module's own helper.** Copy it into your own code. If you would rather keep
   the kit's, put `export` back in the kit file yourself: an edit to a package file is the app's,
   and every upgrade merges it (`docs/CONCEPTS.md` §13.3).

### How a public name is retired

From 1.0.0 the kit keeps a ledger of every public export: its name, its kind and a hash of its
signature. Each release is checked against the ledger of the release before it:

- **Added**: free.
- **Changed shape**: the release notes list it as `compatible` (your code keeps compiling) or
  `breaking` (it may not).
- **Removed, or changed so your code breaks**: allowed only for a name that was already
  deprecated in a released version, and only in a release at least one minor version after the
  first release that carried the deprecation. That release is marked `breaking`. A major release
  may remove a name that was never deprecated, but it still lists it.

A deprecated name says what to use instead in its doc comment, which your editor shows when you
hover it: `@deprecated Use recordActivityAs.`, or `@deprecated No replacement: …` with the reason.
Nothing fails while you call it. Each release's notes end with a table of the public exports it
changed: the name, the change, and the replacement.

The ledger starts with 1.0.0. Releases before it carry no table and promise nothing about names.

**The deprecated names in this release:**

| Name | Use instead |
|---|---|
| `ServerPlugin.agentTools` | `tools` |
| `showSuccessToast`, `successMessage` on a UI request | none: the kit shows errors only |
| `bucket` on a confirmed upload | `storage` |

**Removed before 1.0.0**, each deprecated in a 0.x release:

| Name | Use instead |
|---|---|
| `roleLabel` (`@rocketflare/kit-contracts/org/tenants`) | `roleLabelIn` |
| `recordActivity` | `recordActivityAs` |
| `isAdminLevel` | `seesAllRows`, or `ctx.can(…)` for a power |
| `dispatchScheduled` (`@testkit/integration`) | `runCron` |
| `MAX_PLUGIN_UPLOAD_LIMIT_BYTES` | none: declare an upload target |
| `ServerPlugin.uploadPaths`, `.uploadLimits` | `uploadTargets` |
| `pluginUploadLimits`, `UploadLimit`, `MULTIPART_OVERHEAD_BYTES`, `ApiBodyLimitOptions.pluginUploadPaths` / `.uploadLimits` (`@rocketflare/kit-core/http/middleware/body-limit`) | none: declare an upload target |
| `uploadPathIssues`, `uploadLimitIssues` (`@testkit/fixtures/plugins`) | `uploadTargetIssues` |
| the CLI's `ApiClient.postForm` | `upload` |
| the UI client's `api.postForm` and its `upload(url, formData)` overload | `api.upload` |

`actor` on every context, and `contracts`, `platform` and `units` on `AgentToolContext`, are
required: every context the kit builds carries them, and one a test assembles by hand must too.

### What a plugin's `kit` and `uses` mean

A plugin's `plugin.json` carries two compatibility keys. `kit` is a semver range of the kit
releases it supports (`">=1.0.0 <2"`), written by its author. `uses` names every kit export the
plugin imports, entry by entry, derived from its source by `pnpm plugin export`.

`pnpm plugin check`, `add`, `upgrade` and `list` read both against this kit, in your app as in
the kit. They compare each name in `uses` with the kit's ledger (`packages/kit-tools/ledger/<package>.json`,
one row per export of every kit package, shipped in every app):

| What the comparison finds | `plugin add` / `upgrade` | `plugin check` |
|---|---|---|
| This kit outside the plugin's `kit` range | warns | warns |
| A name the kit does not have | warns, naming the member and its replacement import when it moved | fails |
| A deprecated name | warns, with its replacement | warns |
| An import outside the kit's plugin entries | — | warns |

Nothing here refuses an install. Where a used member's type changes in a way that breaks your
code, `pnpm gate`'s typecheck fails: that is the proof, and why `plugin check` is not a gate step
of its own. `pnpm kit:upgrade` lists each installed plugin the target release breaks (a name it
removed, or a version outside the range) as an item of its report, and writes nothing to it.

A plugin exported before 1.0 carries a `minKit` floor and `hashes`; `pnpm plugin export` turns the
floor into a range and drops the hashes, and `plugin check` refuses both by name until then.

## 2. The actor

Every piece of work in the kit acts for somebody, and that somebody is one type, `Actor` (import
the type from `@rocketflare/kit-sdk/types`). It has three kinds:

| Kind | What it is | Its fields |
|---|---|---|
| `person` | somebody signed in | `via` (`session`, `apiKey`, `mcp`, `runRequester` or `callback`), `userId`, `tenantId`, `role`, `groupIds` |
| `system` | a unit doing its own work: a job, a cron task, an event delivery, an inbound email, a run nobody asked for | `unit` (`kit:core`, a plugin's id, a domain's id), and `onBehalfOf` when it stands in for a person |
| `public` | a request nobody has proved, such as a public site | none |

**Where it comes from.** You never build one. The kit builds a person where it builds an
ability (the session and API-key middleware, a run's requester, a plugin callback, a job's
enqueuer), and a system actor only in its dispatchers (the job consumer, the cron runner, the
email handler, the event delivery, the agent runtime). A system actor carries a type brand only
the kit writes, so an object literal does not type-check as one. Read it where it is handed to
you:

- a request: `auth.actor`, on the request's auth context;
- a job, cron task, email handler, event subscriber, tool, agent or public mount: `ctx.actor`.

**What takes it.** A function that writes on somebody's behalf takes the actor, or the request's
`auth`, which carries the actor and the ability. The forms that take one end in `As`:
`recordActivityAs(db, input, actor)` writes an activity row stamped with who did it (the record's
`actor_kind`, `actor_unit` and `actor_via` columns); `inviteMemberAs(deps, input)` and the other
`…As` services check `deps.auth`'s ability, then act as it.

**A job remembers who enqueued it.** When a request, a job, a cron task or a run enqueues a job,
the envelope is stamped with its actor; nobody can stamp another's. When the job runs:

- a **system** stamp runs it as that unit's system actor;
- a **person** stamp looks the person up again in the job's tenant, as they are now. If they no
  longer have access (removed, blocked, or never a member), the kit **refuses** the job: it does
  not run, it is acknowledged, the job's unit's `onJobDropped` hook runs (a pending document is
  left `failed`, so it can be retried), and the tenant's activity log gets a `job.refused` row
  naming the job type, the person and the reason `enqueuer_lost_access`. The worker log has the
  warning `jobs: the person who enqueued it no longer has access; refused`;
- two job types run anyway, as their unit's system actor on the person's behalf, because the
  work outlives the person: `tenant.purge` and `event.deliver`;
- a job with no stamp (enqueued before this release, or by code that built its own platform) runs
  as the system actor of the unit that handles its type (kit-core's for a type no unit claims):
  every job's context carries an actor.

A refused job whose payload names no tenant has no activity log to write to: the worker log's
warning is its only record.

**What a plugin context carries.** `ctx.actor` is on every context the kit builds: a request's
person, a cron task's, email's or event delivery's unit, a job's stamp, a run's actor, the public on
a public mount, and on a tool's context the chatting person, the MCP client's person or the run's
actor, and the system actor of a plugin's Workflow on its steps. On the published types it is
still optional, so a context you build by hand in a test compiles; an adapter (`toolCtx`,
`agentCtx`) handed one with no actor hands on the public actor. **With the plugin majors it becomes
required** on every context, as do `contracts`, `platform` and `units` on `AgentToolContext`. The
test kit's context builders (`@testkit/unit`) already fill them in.

## 3. One host for the units and the contracts

The kit reads two app-lifetime lists: the units (kit units, plugins, domains) and the contracts
built from them (job types, agent keys, feature flags, realtime events). A kit function that needs
both takes them as one value, `HostSlice<K>`, where `K` names the contract parts it reads
(`HostSlice<'features'>`). A route hands it `hostOf(c)`; a job, cron or plugin context already is
one, as is the app's `kit`. The point: two separate parameters could be filled from two different
compositions, and one value cannot. A function that needs only one list still takes `unitsOf(c)`
or `contractsOf(c)`. Who is acting never travels in the host; it travels beside it.

## 4. Conformance

A **contract** is a rule a part of the kit must keep, whoever implements it: a database driver, a
platform capability (jobs, storage, runs, realtime, limits, switches, AI, document conversion,
inbound email, outbound mail), the role matrix, the unit hooks, or the routes of one area. A
**conformance suite** is the contract written as tests that take the implementation as an
argument, so the same tests run against the Cloudflare implementation, the test kit's in-memory
fakes, and another runtime's own. The suites live in the test kit, `@testkit/conformance/*`, and
each is declared with `conformance('<contract>', title, body)`.

The kit declares 39 contracts, and each has a suite:

| Group | Contracts | Run in your gate by |
|---|---|---|
| database | `database:driver` | the driver kit check, `packages/kit-testkit/checks/driver/{driver,identity,unreachable}.test.ts`, under your suite driver and, where your app runs two drivers, again under the other |
| platform | `platform:jobs`, `:storage`, `:runs`, `:realtime`, `:limits`, `:switches`, `:ai`, `:converter`, `:email`, `:mailer` | the kit's own proof of its Cloudflare platform (kit-only); in your gate only when your `src/kit.ts` builds another platform: the platform kit check, `packages/kit-testkit/checks/platform/`, over the implementations your `tests/test-app.ts` hands in (`platform`) |
| roles | `roles` | the roles kit check, `packages/kit-testkit/checks/api/roles-conformance.test.ts` (your app's matrix); the suite's own proof over four matrices is kit-testkit's (`TEST_KIT_PACKAGES=kit-testkit`) |
| unit hooks | `units:hooks` | kit-testkit's own test (`TEST_KIT_PACKAGES=kit-testkit`): its subject is the kit's dispatchers |
| routes | `route:<area>` for access, activity, admin, agents, ai, auth, budgets, chat, documents, domain-grants, evals, features, feedback, groups, health, home, invitations, keys, knowledge, mcp, me, members, notifications, tenant, traces, uploads (26) | the route kit check, `packages/kit-testkit/checks/api/route-conformance.test.ts`, over your app; a case you changed on purpose is waived in `apps/web/src/kit-checks.ts` (`routeWaivers`), and a gated flag of your own your deployment ships is named there (`routeFeatures`) |

They are ordinary tests in the `api`, `config` and `driver` projects, so `pnpm test` and
`pnpm gate` run them all. To run one: `pnpm test api packages/kit-testkit/checks/api/route-conformance.test.ts`,
`pnpm test driver`.

### Route contracts

A route the CLI or the UI calls is described once, in `@rocketflare/shared/routes/<area>`, by
`defineRoute({ … })` (161 contracts today): its method and path, who may call it (`public`,
`signed-in`, or `session` for a browser only), its query, body and response schemas, how it
answers (`json`, `ndjson`, `sse` or a redirect), its status codes, the errors it declares (status,
code and when), and the cookies it sets. The callers are built from the same object:

- the CLI: `callRoute(client, route, call)` (`packages/kit-cli/src/routes.ts`), which fills the path,
  sends the body and parses the answer with the contract's response schema;
- the UI: `routeUrl(route, call)` for a URL and `callRoute(route, call)` for a request
  (`packages/kit-ui/src/api/route-call.ts`);
- anywhere: `pathOf(route, …params)` for the path alone.

The route suite for an area sends each contract's requests through your app's real middleware and
checks the answers against the contract: the status, the response schema, each declared error,
sign-in and API-key refusals, and the cookies. **A route you edit, or copy out and keep, must
still answer its contract**: the same path and method, a response its schema parses, the declared
errors for the declared cases. If you change what a route answers on purpose, the area's suite in
your gate fails, and that is the signal that the kit's own callers (the CLI, the UI hooks) no
longer match it either.

## Known gaps

- **You cannot see a module's tier in your app.** The tier lists and the ledger live in the kit
  repository; a copy receives the plugin API page (`docs/plugin-api.md`) and each release's
  exports table, not the whole list.
- **Only domains and plugins are checked.** A private module does not resolve at all (it is not
  in its package's `exports`), but an import from the rest of your app into a kit-internal
  (`internal/`) entry resolves, and nothing in your app refuses it.
- **The upgrader does not scan your app** for the changed or deprecated exports it calls. Its
  report's "Export changes" lists what the release added, removed or changed per package; read it,
  and the release's exports table, against your imports.
- **Compatibility is by name.** `plugin check` finds a name the kit removed, never one whose
  signature changed: the gate's typecheck is what catches that.
- **The ledger starts with 1.0.0.** A release before it ships none, so a plugin cannot be compared
  with one, and `removed` lists only what was taken away from 1.0.0 on.
- **A compatible change is declared, not proved.** The kit does not check that the new signature
  accepts every old caller.
- **`job.refused` is an activity row, not an audit row**, and a refused job that names no tenant
  is only logged. A plugin's own job type cannot opt out of the refusal.
- **What the conformance suites do not reach**: the platform suites run on the kit's binding
  fakes, not on real Queues, R2, KV, Workflows, Durable Objects or Workers AI; the route suites
  have no contract for `/ws` or the OAuth endpoints, run with the kit's default member cells
  rather than your matrix (`docs/ROLES.md`), and two pages (the magic-link confirmation and the
  profile page) still call their routes without a contract; the unit-hooks suite states
  `onJobDropped` and the seed hooks but does not drive them.
