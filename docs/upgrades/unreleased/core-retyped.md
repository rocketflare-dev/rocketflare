---
breaking: false
migrations: []
areas: [api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit-core's functions take kit-core's own view of the database (`KitDatabase`) and its config slice (`CoreConfig`) instead of the app's whole `Database` and `AppConfig`; nothing changes at run time.

- Every function in kit-core (auth, sessions, tenancy, members, invitations, groups, the admin services, uploads, events, notifications, features, the middleware helpers, the cron tasks) whose parameters named `Database` or `AppConfig` now names `KitDatabase` (`db/client.ts`) or `CoreConfig` (`kit-config/core.ts`), or a `Pick` of it. So do the kit's own input objects (`MemberListScope`, `InvitationWriteDeps`, `MagicLinkDeps`…) and the OAuth provider definitions.
- The app's `Database`, a transaction on it and a higher view (`AiDatabase`…) all pass in with no cast; a transaction opened on the view is the view, so eighteen of the nineteen `tx as unknown as Database` casts in kit-core are gone and the last, into a visibility resource's `setGroups`, is `asAppDatabase`.
- New: `asAppDatabase(db)` in `db/client.ts` and `asAppConfig(cfg)` in `kit-config/registry.ts`, identity functions the kit calls where it hands its view outward: unit hooks (`onTenantCreated`, `onMembershipEnded`, `onUnitToggled`…), a visibility resource's `setGroups`, `grantRows` and `countGrants`, the governance audit writer, a plugin's `ssoPolicy` and `loginMethods`, a unit's `deploymentFeatures`, a public site's declaration. The types those receive are unchanged.
- `withTenantScope` is generic: `fn` gets the handle's own type back (the app's `Database` stays `Database`).
- Unchanged: every carrier (`c.get('db')`, `c.get('config')`, `JobContext`, `TaskContext`, `PluginContext`, the route contexts, `HomeContext`, `PublicCaller`), every hook and plugin type, and the plugin API. The built Worker differs only by the two identity functions and their calls.
- `packages/kit-core/tests/config/kit-database.test.ts` proves the typing; `packages/kit-tools/tests/config/kit-with.test.ts` proves the `with:` rule (on a package's view a `with:` over a relation only the shell's `relations.ts` composes is typed `never` without an error). Rationale: `.claude/rules/kit/database.md`, "Connection".

## How to apply

- A copy that calls kit-core service functions from its own code needs nothing: its `Database`, `AppConfig` and transactions still fit every parameter.
- Take the kit's versions of the kit-core files the release touches, `packages/kit-core/src/db/client.ts`, `packages/kit-core/src/db/internal/tenant-scope.ts` and `packages/kit-core/src/config/registry.ts` among them.
- Take `packages/kit-tools/src/database/kit-with.mjs` with `packages/kit-tools/src/database/kit-with.d.mts`, `packages/kit-tools/tests/config/kit-with.test.ts` and the kit's `packages/kit-core/tests/config/kit-database.test.ts`.
- Take the docs: `.claude/rules/kit/database.md` (the `Database` bullet under "Connection"), `apps/web/src/db/CLAUDE.md` ("Package views") and `apps/web/src/api/services/CLAUDE.md` (the first "Shape" bullet).
- A service of the copy's own that lives beside the kit's keeps `Database`; type a new kit-core service function the kit's way (`db: KitDatabase`, `cfg: CoreConfig`).

## Conflicts to expect

- A kit-core service file the copy edited (recorded in its 0.x `localEdits`; a 1.0 app records such an edit as a patch, `pnpm kit:own <package> patch`) → conflicts on its signature lines and, where it held one, on the removed `tx as unknown as Database` cast → keep the copy's edit and take the kit's parameter types; where the copy's own code in that file passes the handle to a function of its own typed `Database`, wrap it in `asAppDatabase(...)`, never a cast.
- A copy that implemented one of the kit's own scope interfaces by hand (`MemberListScope` and friends) → nothing: the narrower field type accepts its `Database`.
- A copy calling `withTenantScope` with a callback typed `(db: KitDatabase) => …` → keeps compiling; one typed `(db: Database)` on a `Database` handle now matches exactly.

## Verify

- `pnpm --filter @rocketflare/web typecheck` passes.
- `pnpm test config packages/kit-core/tests/config/kit-database.test.ts packages/kit-tools/tests/config/kit-with.test.ts` passes.
- `grep -rn "as unknown as Database" packages/kit-core/src` finds only `db/client.ts`, the driver seam.
- `pnpm gate` passes.
