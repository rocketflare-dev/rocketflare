---
breaking: false
migrations: []
areas: [permissions, plugins, members, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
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
  - row: kit-ui/./hooks/useMemberAccess#MemberAccess
    change: compatible
  - row: kit-ui/./hooks/useMembers#MembersFilters
    change: compatible
---

## What changed

An app can declare a role for outside people (`external: true`), who reach nothing on the app's own host and stay off the
staff roster, and a plugin can offer roles that the app registers.

- `external: true` in `APP_ROLES`: no core permission but the organisation's name, 403 `role_confined` everywhere but
  the session routes, never invited, mapped from an IdP or counted. `.claude/skills/rf-how-do-i/roles.md` §5
- New subject `ExternalMember`: owners and admins hold `read`, and see external users on the People page. A role you
  added `like: 'admin'` gets it too
- `GET /api/members?kind=staff` lists staff only, for pickers; `isExternalRole(ctx, role)` in `@rocketflare/kit-sdk/auth`
- A plugin offers roles in its shared entry and in `"roles"` of `plugin.json`; `pnpm plugin add` prints the line that
  registers them and `pnpm plugin check` warns while it is missing
- With no external role declared, every list, picker and check answers as before

## How to apply

- Run `pnpm web roles:table` and commit `docs/roles-table.md`: the table gains the `ExternalMember` row.
  <!-- applies: always -->
- Before declaring an external role, add `kind: 'staff'` to each `useMembers(...)` call, or `kind=staff` to each
  `/api/members` request, that fills a picker of colleagues in the app's own code.
  <!-- applies: grep apps/web/src/** useMembers\(|/api/members -->

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` passes.
- `pnpm test api packages/kit-testkit/checks/api/roles-conformance.test.ts` passes.
