---
breaking: true
migrations: []
areas: [api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit-core stops exporting 23 names only their own module uses, drops 4 re-exports nothing reads and removes 4 unused names, 3 of them deprecated; nothing changes at run time.

- Unexported (still used inside their module): `cliKeyName` (`api/auth/cli-login.ts`); `localCookieScope`, `scopedCookieJar` (`api/auth/cookies.ts`); `PROVIDERS` (`api/auth/providers/index.ts`); `isWebSocketUpgrade` (`middleware/cors.ts`); `assertSameOriginRequest` (`middleware/csrf.ts`); `publicMountRateLimitName` (`middleware/public-mounts.ts`); `rootLoggerFor` (`middleware/request-logger.ts`); `toApiKeyDto` (`services/api-keys.ts`); `refuseWhileInUse` (`services/group-admin.ts`); `acceptUrl`, `INVITATION_TTL_MS`, `INVITATION_RESEND_COOLDOWN_SECONDS`, `invitationStatus`, `isAssignable`, `roleMayIssue`, `toInvitation` (`services/invitations.ts`); `DatabaseUnavailableError`, `InternalServerError`, `TenantIsolationViolationError` (`utils/core/errors.ts`); `APP_SLUG_RE` (`kit-config/core.ts`); `isActionList` (`permissions/roles.ts`); `MAX_UPLOAD_PATH_BODY_BYTES` (`middleware/body-limit.ts`, deprecated; the deprecated `uploadPaths` cap still uses it).
- Re-exports dropped, the name still exported where it is declared: `API_KEY_SESSION_PREFIX` and `isApiKeySession` from `middleware/auth.ts` (now only `api/auth/api-key-session.ts`), `SESSION_COOKIE_NAME` from `middleware/csrf.ts` (now only `api/auth/cookies.ts`), `oidcEndSessionUrl` from `api/auth/providers/index.ts` (now only `api/auth/providers/oidc.ts`).
- Removed: `IDP_SESSION_MAX_AGE_DEFAULT_DAYS` (`api/auth/cookies.ts`, read by nothing); the deprecated `INVITATION_ROLES` (`db/schema/team-invitations.ts`) and `MEMBERSHIP_ROLES` (`db/schema/tenant-users.ts`), so the schema barrel `@/db/schema` no longer has them; the deprecated `UnknownRoleError` (`permissions/abilities.ts`, never thrown).
- `db/schema/pkg/core.ts` names every export of each kit-core table file instead of `export *`: what it exports is unchanged apart from the two arrays above.

## How to apply

- Take the kit's versions of the files named above.
- Run `pnpm typecheck`. A copy's own code importing one of these names fails there, naming the import:
  - a re-export dropped: import the name from the file it is now only exported from (above);
  - `INVITATION_ROLES`: the app's assignable roles, `contracts.roles.assignableRoleSchema`; `MEMBERSHIP_ROLES`: the app's roles, `contracts.roles.keys`;
  - `UnknownRoleError`: nothing throws it; tell an unknown role's empty ability apart with `unknownRoleOf(ability)` (it names the role);
  - any other name, the first answer that fits: a re-export → import it from the module that declares it; a type alias of a zod schema or a route contract → `z.infer<typeof schema>`, or the contract's `RouteResponse<typeof route>` / `RouteBody<typeof route>`; any other type → type the value where it is used (never `Parameters<typeof fn>`, which moves when the function does); a module's own helper → copy it into the copy's own code, or keep `export` on it in the kit file as a recorded patch (`pnpm kit:own <package> patch`; `localEdits` on 0.x).

## Conflicts to expect

- `packages/kit-core/src/schema.ts` → a copy that added its own table file to kit-core's slice keeps its `export *` line beside the named ones, or writes its names out too.

## Verify

- `pnpm typecheck` passes.
- `pnpm gate` passes.
