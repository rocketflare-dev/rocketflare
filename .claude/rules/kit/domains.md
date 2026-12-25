---
paths:
  - apps/web/src/*/index.ts
  - apps/web/src/*/public.ts
  - apps/web/src/app.ts
  - apps/web/src/app-ui.ts
  - apps/web/src/app-schema.ts
  - packages/shared/src/app.ts
  - apps/cli/src/app.ts
  - packages/kit-examples/src/**
---

# App domains

A domain holds this app's own concepts and logic. Its slots are a plugin's:
`.claude/rules/kit/plugin-server.md`, `.claude/rules/kit/plugin-ui.md`.

## One example file per need

Read the file you need, never the whole folder. `example-hr` is the small one. The examples live in
`packages/kit-examples`, laid out as a domain's files sit in the app (its `README.md`, "Folders");
`pnpm examples add <id>` copies one in to run it.

| Need | File |
|---|---|
| the declaration | `packages/kit-examples/src/example-hr/web/index.ts` |
| contracts | `packages/kit-examples/src/example-hr/shared/index.ts` |
| table | `packages/kit-examples/src/example-hr/web/db/schema.ts` |
| service, tenant-scoped | `packages/kit-examples/src/example-hr/web/server/leave-actions.ts` |
| routes | `packages/kit-examples/src/example-hr/web/server/routes.ts` |
| tool for chat and MCP | `packages/kit-examples/src/example-hr/web/server/tools.ts` |
| chat on a record's page, its tools chosen | `packages/kit-examples/src/example-sales/web/server/lead-chat.ts`, `ui/pages/LeadPage.tsx` |
| seed | `packages/kit-examples/src/example-hr/web/server/seed.ts` |
| UI half, nav, query keys | `packages/kit-examples/src/example-hr/web/ui/index.ts`, `ui/query-keys.ts` |
| page with its queries | `packages/kit-examples/src/example-hr/web/ui/pages/LeavePage.tsx` |
| agent, one forced tool call | `packages/kit-examples/src/example-agents/web/server/summarize-text.ts` |
| agent started on a record | `packages/kit-examples/src/example-sales/web/server/qualify-agent.ts` |
| API test | `packages/kit-examples/tests/example-hr/api/example-hr.test.ts` |
| UI test | `packages/kit-examples/tests/example-hr/ui/leave-nav.test.tsx` |

## Declaring one

- **Where it lives**: `apps/web/src/<id>/` with `index.ts` (`defineDomain`), `server/`, `ui/`
  (`defineDomainUi`), `db/schema.ts`, and at most one `public.ts` and one `ui/public.ts`. Contracts in
  `packages/shared/src/<id>/`, commands in `apps/cli/src/<id>/`, tests in
  `apps/web/tests/<id>/{api,ui,config}`
- **Five lists wire it**, one line each: `apps/web/src/app.ts`, `app-ui.ts`, `app-schema.ts`,
  `packages/shared/src/app.ts`, `apps/cli/src/app.ts`. An upgrade never writes them
- **Everything carries its id**: job types, events and agent keys `<id>.x`, prompt keys `<id>-x` (a hyphen),
  `/api/<id>`, query keys `<id>:…`, tables from
  its prefix (the id's first segment and `_`, or `tablePrefix`, or an exact `tables` list)
- **Write `dependsOn`, `tablePrefix` and `tables` as literals**: the boundary check reads them from source
- **A domain cannot fill** `loginMethods`, `ssoPolicy` or `apiPrefixes`: those are a plugin's. It may serve
  `publicSites`: write `hostsVar` as a literal in `defineDomain`, add the var to both tomls, then run
  `pnpm provision cloudflare <env>` and `pnpm provision urls`
- **`access` is live** (`'tenant'`, the default, or `'groups'`): it holds for every organisation that has not
  chosen in Settings → Domains, so changing it in code changes who gets in at the next deploy. For an organisation
  that must not change, save its mode there first
- `budget` caps what the domain's runs and its `streamChat` may spend in a day, and its active runs
- A rollout flag gates the mount (`requireFeature`) and each agent (`meta.feature`). It is never a reason to
  split a domain

## Reaching another unit

| You need | Use |
|---|---|
| to react when something happened | its event |
| to read or command it now | its `public.ts`, with the caller's context, along a `dependsOn` edge |
| its component or hook | its `ui/public.ts`, from your own `ui/`, along the same edge |
| to show something on a public site a plugin serves | `blocks/index.ts`, imported by that plugin's `app/` folder. The browser loads it: server code only inside `load: () => import('./x.load')` |
| an agent over both | one run: `ctx.tools` already holds every unit's tools |

- Every function in `public.ts` is `definePublic('<id>', fn)`, so it refuses while the unit is off. The
  callee's grants are not asked: the caller's door decided
- `dependsOn` names plugins too, and has no cycles
- **A plugin that needs a domain never imports it**, save in its `app/` folder, which is the app's
  (`apps/web/src/plugins/KIT.md`). It declares an extension key the domain fills, or
  publishes a function the domain calls in its own transaction (the domain lists the plugin in
  `dependsOn`), or emits its own event
- **Another unit's table objects skip its switch and its rules**: the check only warns
- **Code two domains share** has one home. Server code belongs to the domain that owns the concept, reached
  through its `public.ts`; when neither owns it, a third domain holds it. Pure code (schemas, constants, a
  formula) may sit in `packages/shared/src/`. A shared folder under `apps/web/src/` fails the check

## The check

**Run it right after wiring the domain into the app's lists, and again after its tests are written**, not
first in the gate: it takes seconds. `pnpm test config packages/kit-testkit/checks/config/units.test.ts` finds an undeclared kit import,
another unit's internals, a domain missing from `dependsOn`, an export of `public.ts` without
`definePublic`, and a table outside its namespace. Each finding names the fix. An import between two
of the app's own domains, or from a plugin missing from `dependsOn`, only warns; a cycle, an export without
`definePublic` and a table outside its namespace fail.

Moving an app-owned plugin into a domain: `.claude/skills/rf-plugin/adopt-as-domain.md`.
