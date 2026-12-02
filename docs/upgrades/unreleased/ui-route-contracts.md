---
breaking: false
migrations: []
areas: [ui, shared, api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every kit UI hook outside the AI areas builds its request from a route contract through `callRoute` / `routeUrl`, and a conformance suite per area holds the app's routes to those contracts, redirects and cookies included.

- New route contracts in `@rocketflare/shared/routes/<area>`: `access`, `admin`, `budgets`, `home`, `invitations`, `mcp` and `notifications`, plus the missing routes of `auth`, `domain-grants`, `feedback`, `groups`, `keys`, `me`, `members`, `tenant` and `uploads` (`uploadContentRoute`, the Worker's own upload URL). Each is built from the existing zod schemas; new shared names are `linkedProvidersSchema` (`auth`) and `pendingInvitationSchema` / `pendingInvitationsResponseSchema` (`tenants`).
- `defineRoute` takes four more fields: `auth: 'session'` (a browser session only; an API key is refused), `encoding: 'binary'` beside `'json'` and `'multipart'`, `redirect: 'app' | 'external' | null` (where a 302 goes) and `cookies: { set, cleared }` (the cookie names a success sets or clears). `SESSION_COOKIE` and `OAUTH_STATE_COOKIE` are exported from `routes/auth`.
- `apps/web/src/ui/lib/route-call.ts`: `callRoute(route, call, options)` and `routeUrl(route, call)`. The hooks keep their exported names and signatures and every request is byte-identical; `api.upload` builds its presign and confirm calls from the uploads contracts.
- Three hooks now parse what the route answers instead of a tolerant guess: `useUpdateMemberRole` parses `{ userId, role }` (it parsed a whole member and failed every time), `useEnterSupport` applies the session the route answers, and `useCreateTenant` selects the tenant the route answers.
- `@testkit/conformance/routes/<area>` gains `describeAccessRoutes`, `describeAdminRoutes`, `describeBudgetsRoutes`, `describeHomeRoutes`, `describeInvitationsRoutes`, `describeMcpRoutes` and `describeNotificationsRoutes`; `RouteHost` gains optional sessions, a person, a global admin, a sign-in provider, an address behind single sign-on and seeds, and `host.ts` exports `cookiesOf`, `expectCookies`, `itRefusesApiKeys` and `required`. A route whose host member is missing fails its test by name.
- The conformance declaration lists these areas as covered, with no path prefix left; `/ws` and the OAuth consent page's `/oauth` calls have no route contract (`docs/CONCEPTS.md` §4).

## How to apply

- Take the kit's `packages/shared/src/routes/`, `packages/shared/src/auth.ts` and `packages/shared/src/tenants.ts`.
- Take the kit's `apps/web/src/ui/lib/route-call.ts`, `apps/web/src/ui/lib/api-client.ts` and `apps/web/src/ui/hooks/`; a hook the copy edited keeps its edit, with its `api.<method>('/api/...')` replaced by `callRoute(<route>, { params, query, body })`.
- Take the kit's `apps/web/tests/kit/conformance/routes/` and `apps/web/tests/api/route-conformance.test.ts`; if the copy changed a fixture the host reads, edit the host object in that file, never a suite.
- Take `scripts/lib/kit-conformance-contracts.mjs`, `scripts/lib/kit-packages.mjs` and `scripts/kit-conformance-baseline.txt`, then run `pnpm kit:boundaries`.
- A page of the copy's own that calls a route by path may keep doing so; `pages/MagicLinkConfirm.tsx` (a form post) and `pages/Profile.tsx` (a full-page link to `/auth/:provider`) still do in the kit.

## Conflicts to expect

- `apps/web/src/ui/hooks/<name>.ts` where the copy edited a hook → keep the edit and build the request from the area's contract.
- A copy whose route answers differently from a contract (another error code, an extra status) → the conformance suite names the route; widen the contract in `packages/shared/src/routes/<area>.ts`, or change the route back.

## Verify

- `pnpm test ui` passes.
- `pnpm test api apps/web/tests/api/route-conformance.test.ts` passes.
- `pnpm kit:boundaries` passes.
- `pnpm gate` passes.
