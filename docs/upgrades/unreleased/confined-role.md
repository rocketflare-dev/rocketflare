---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-contracts/./plugins/api#ERROR_CODES
    change: compatible
  - row: kit-contracts/./registry/roles#AddedRole
    change: compatible
  - row: kit-contracts/./registry/roles#RoleContract
    change: compatible
---

## What changed

An app may declare an added role confined to API path prefixes (`AddedRole.confinedTo`): an outside party's role, shut by default at every credential door with 403 `role_confined`.

- `AddedRole.confinedTo` and `RoleContract.confinedTo` (kit-contracts `registry/roles`), `CONFINED_ROLE_SESSION_PATHS`, and `ERROR_CODES.roleConfined` (`role_confined`).
- kit-core's `refuseConfinedRole` runs in `resolveCookie` (a session resolves only under the role's prefixes and the session paths) and in `tenantAuthContext` (an API key or MCP token held in the role never resolves); `/ws` checks the role in the organisation the socket asks for. A global admin is never confined.
- `resolveDomainRoles` never raises a confined role through a group's domain grant.
- `buildRoleContracts` refuses an empty `confinedTo`, a prefix not below `/api/`, a confined role `like: 'admin'`, with `unitGrantsAs` other than `member` or `null`, or ranked at admin's 200 or above, and any role's `unitGrantsAs` other than `admin`, `member` or `null`. `checkMatrix` refuses a confined role a cell action beyond the kit member's, or `seesAllRows`; a unit grant is never run for it as `admin` or `owner`. `unitsMiddleware` refuses, on the first request, a confined prefix under no app unit's `/api/<id>` or outside mount (a kit route such as `/api/keys`).
- No unit's code acts for a confined role: `RequestCtx.startAgentRun`, kit-agents' `startRun`/`startRunBatch`, `runRequester`, `authRequester` and `memberCan` answer 403 `role_confined`.
- Found during an app's replant.

## How to apply

- Nothing to do unless an outside party holds a role in your app. To shut one: add `confinedTo: ['/api/<prefix>', …]` to its declaration in `packages/shared/src/units.ts` (`docs/ROLES.md`, "A role for an outside party"), and drop any per-router allowlist you kept for it.
- An app that edited these kit files the same way finds kit and app equal at this upgrade, except `registry/roles.ts`, which now also validates `confinedTo`: take the kit's file. Check your role's prefixes pass (each below `/api/`, no trailing `/`) that it is not `like` or `unitGrantsAs` `admin`, ranks below 200, holds no cell beyond a member's, and that each prefix sits under one of your units' `/api/<id>` or outside mounts.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-core/tests/api/roles-confined-role.test.ts` passes.
- `pnpm test config packages/kit-core/tests/config/added-role-refusals.test.ts packages/kit-core/tests/config/domain-roles.test.ts` passes.
- `pnpm gate` passes.
