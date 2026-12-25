---
breaking: false
order: first
migrations: []
areas: [permissions, plugins, members, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./checks#KIT_CHECK_KEYS
    change: compatible
  - row: kit-contracts/./plugins/api#SharedPlugin
    change: compatible
  - row: kit-contracts/./plugins/types#SharedPlugin
    change: compatible
  - row: kit-contracts/./registry/permissions#CORE_SUBJECTS
    change: compatible
  - row: kit-contracts/./registry/roles#AddedRole
    change: compatible
  - row: kit-contracts/./registry/roles#RoleContract
    change: compatible
  - row: kit-contracts/./routes/members#listMembersRoute
    change: compatible
  - row: kit-core/./org/members#listMembers
    change: compatible
  - row: kit-tools/./checks/shared-imports#sharedImportsScan
    change: compatible
  - row: kit-ui/./hooks/useMemberAccess#MemberAccess
    change: compatible
  - row: kit-ui/./hooks/useMembers#MembersFilters
    change: compatible
---

## What changed

An app can declare a role for outside people (`external: true`), kept off its own host and the staff roster; a plugin can
offer roles to register. A role the app no longer declares now reaches nothing.

- `external: true` in `APP_ROLES`: no core permission but the organisation's name, 403 `role_confined` everywhere but
  the session routes, never invited, mapped from an IdP or counted. `.claude/skills/rf-how-do-i/roles.md` §5
- New subject `ExternalMember`: owners and admins hold `read`, and see external users on the People page. A role you
  added `like: 'admin'` gets it too
- `GET /api/members?kind=staff` lists staff only, for pickers. For the app's own queries, `staffOnly` and
  `isExternalRole` in `@rocketflare/kit-sdk/auth` take the context, or `contracts` in a service that has none
- A plugin offers roles in its shared entry and in `"roles"` of `plugin.json`; `pnpm plugin add` prints the line that
  registers them and `pnpm plugin check` warns while it is missing. The `shared-imports` check accepts that import, of the
  plugin's `/contracts` entry in `packages/shared/src/units.ts` and nothing else of a plugin's there
- **A person whose stored role the app does not declare now gets 403 `role_confined`** on every route but the session's,
  over a session, an API key, the CLI, MCP and the websocket. Before, such a person only lost their permissions.
  Owners and admins see them on the People page and give them a role; other roles, pickers and
  groups leave them out, and an identity provider moves them only if it wrote the membership
- **An unknown field in `APP_ROLES` is refused at start**, so a misspelt one no longer passes unnoticed
- In an app with an external role, `pnpm gate` fails (`staff-queries`) on a query of `tenant_users` whose file does
  not say who counts, or a page that lists members without `kind: 'staff'`. `everyMemberQueries` in
  `apps/web/src/kit-checks.ts` lists the files that mean everybody
- A unit's grant that gives an external role one of the kit's subjects stops the app on its first request
- In a test, `roleThatCan`, `roleThatCannot`, `roleWhere` and `tenantRoleKeys` of `@testkit/integration` never answer an
  external role: "someone who may not" is one of the organisation's own people. Name an external role yourself to test it
- With every stored role declared and no external role, every list, picker and check answers as before

## How to apply

- Before deploying, look for people the stricter rule would shut out: `select role, count(*) from tenant_users group by
  role`. Give everyone in a role that is not built in or in `APP_ROLES` one that is, on the People page.
  <!-- applies: always -->
- Start the app once and open a page before deploying: a field of `APP_ROLES` in `packages/shared/src/units.ts` that the
  kit does not know, such as a misspelt one, was ignored and now stops the app from starting.
  <!-- applies: edited packages/shared/src/units.ts -->
- Run `pnpm web roles:table` and commit `docs/roles-table.md`: the table gains the `ExternalMember` row.
  <!-- applies: always -->
- Before declaring an external role, add `kind: 'staff'` to each `useMembers(...)` call, or `kind=staff` to each
  `/api/members` request, that fills a picker of colleagues in the app's own code.
  <!-- applies: grep apps/web/src/** useMembers\(|/api/members -->
- Before declaring an external role, find the app's own queries that mean colleagues, such as a member list, mentions or
  task owners: `grep -rnE "tenantUsers|tenant_users" apps/web/src`. Add `staffOnly(ctx)` from
  `@rocketflare/kit-sdk/auth` to the `where` of each, beside its organisation, or `staffOnly(contracts)` with `contracts`
  from `@rocketflare/shared/contracts` where there is no context. Check a person given by id with `isExternalRole`. A picker that reads `users` alone goes through `tenant_users` first.
  <!-- applies: grep apps/web/src/** tenantUsers|tenant_users -->

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` passes.
- `pnpm test api packages/kit-testkit/checks/api/roles-conformance.test.ts` passes.
