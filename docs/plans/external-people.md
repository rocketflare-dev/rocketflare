# External people: kit seams for consumers and outside organisations

Status: design, not started. Target: kit 1.1 (additive; nothing here changes a 1.0 public row).
Read against `main` at 5344cd79e.

## Why

Two kinds of people sign in to an app but are not its staff:

- **Consumers (B2C).** People who register on a tenant's public site, sign in there, and see
  pages that anonymous visitors do not. The app chooses the word they see ("member", "customer",
  "subscriber"). The kit's own `member` role is a different thing, so the design never calls them
  members.
- **Outside organisations (B2B).** People at a customer, supplier or partner company who sign in
  to a portal on its own hostname, one host per relationship kind. The portal looks like the app
  (the kit chrome) and shows different content.

Both are meant to be plugins. Neither can be one today. CONCEPTS §1 says so in its known gaps:
"no identity for people outside every organisation (guests, customers of a member business) other
than a link or a tenant API key" (`docs/CONCEPTS.md:504`). This plan lists the seams the kit needs
so that a plugin can build either one without editing kit code.

## Settled

- **Tenants are tenants.** An outsider is a person with a membership *in the owner tenant*, under a
  role that holds almost nothing. An outside company is a row a plugin keeps, never a tenant. No
  linked tenants (#280, #288).
- **One session kind.** Plugins never write `user_sessions`, cookies or `tenant_users`
  (`docs/CONCEPTS.md:4056`). Every seam below mints the kit's own session.
- **Additive.** Each seam is a new optional slot, a new option or a new table. A 1.0 app that
  installs neither plugin sees no change.

## What is missing today

| Gap | Where |
|---|---|
| A plugin cannot offer a role. No base role sits below `member`, and `member` reads the members list, chat and documents | `docs/ROLES.md:319`; `packages/kit-core/src/permissions/roles.ts:246-299` |
| No role can be kept out of the main shell. `ProtectedRoute` checks only signed-in and has-a-tenant, and `Layout` always renders the app's one nav | `packages/kit-ui/src/components/guards/ProtectedRoute.tsx:28-44`; `packages/kit-ui/src/components/shell/Layout.tsx:89` |
| No signed-in surface on another host. `publicSites` is GET/HEAD plus form POSTs, drops `cookie` and `authorization` on a render that fills the cache, and refuses to cache a `Set-Cookie` | `packages/kit-core/src/http/middleware/public-sites.ts:233-258, 406-413, 475-481` |
| No sign-up into an existing tenant. `SIGNUP_MODE=open` creates a personal workspace, and nothing can hook `admitUser` or `onNoTenant` | `packages/kit-core/src/identity/admission.ts:151-229, 311-370` |
| The identity seam takes only an `IdpAppRole` | `packages/kit-sdk/src/identity.ts:153, 223, 299` |
| Grants cannot see the person. `RoleGrant` gets the role, features and domain roles, but no user id and no attributes | `packages/kit-core/src/permissions/internal/abilities.ts:47`; #280 "Plugin grants can't see the person" |
| A host binds to a tenant by slug, and a slug can be renamed or reused | `docs/CONCEPTS.md:4053-4055`; `packages/kit-core/src/org/internal/tenant-creation.ts:304` |

## The seams

Build them in the order S1, S5, S2, S4, S3, S6. A B2B portal plugin needs S1–S5 and a B2C plugin
needs S1, S4, S5 and S6. Each seam lands with its CONCEPTS section, ledger rows, a porting-note
fragment, `docs/plugin-api.md`, and a conformance suite for any contract a sealed caller depends on.

A fresh-agent attacking review of the first draft found five blockers and nine other problems.
They are folded into the seams below and listed under "Review findings" at the end.

### S1. Plugin-offered roles and an `external` base

- A plugin's shared entry may export `roles` built with `defineRoles`. As planned in
  `docs/plans/hybrid-kit-1-0-roles.md:485`, nothing is registered until the app adds the role to
  `APP_ROLES`. `plugin add` prints the line to add, and `plugin check` warns when an installed
  plugin's role is missing from the app's registry.
- **`external` is a base, not a fifth built-in role.** Adding a built-in role would change
  `MembershipRole`, which is not additive. `RoleBase` (`packages/kit-contracts/src/registry/roles.ts:34`)
  grows from `'admin' | 'member'` to `'admin' | 'member' | 'external'`, and `withAppRoles`
  (`packages/kit-core/src/permissions/roles.ts:333`) builds an `external`-based role from an empty
  matrix instead of copying a built-in role's cells. The only core cell it holds is reading the
  tenant's name and brand. Plugin `grants` add the rest.
- **An `external` role forces these properties**, and `checkMatrix` refuses any other value:
  - `invite: false`: staff cannot invite an external role through the kit's invitations.
  - `idp: false`: no identity plugin's `signIn` and no `OIDC_ROLE_MAP` can assign it.
  - `unitGrantsAs: null`: a domain grant never raises it. `permissions/internal/domains.ts:41-46`
    skips external roles.
  - `countsAsMember: false`.
- **The one way in** is `register` (S4) by the plugin that offers the role. The existing
  `invite` / `idp` flags carry the rest, so no new `assignable` property is needed.
- **The kit's own surfaces leave external people out**, and the tests cover each:
  - The members list, every member picker and `TenantMember` reads exclude external roles unless
    the viewer holds a new cell, `read ExternalMember`. Today `countsAsMember` is read only by the
    home and admin counts (`home.ts:85`, `admin.ts:261`), and `member` reads `TenantMember`
    (`roles.ts:271`). Without this, every staff member could list every customer's email.
  - Refuse `/auth/cli`: `confirmCliLogin` mints a `scopes: ['*']` key with no role check
    (`packages/kit-core/src/identity/sign-in/cli-login.ts:113-118`).
  - Refuse `/oauth/authorize`, and `mayConnect` is false for an external role (MCP's default
    `connectPolicy: 'everyone'`, `packages/kit-mcp/src/internal/settings.ts:117-121`).
  - Refuse agent runs and chat unless a grant names them.
  - Refuse `/ws`, or tag sockets by role so tenant-wide nudges (`realtime.ts:30-34`) never reach
    one.
- Extends #280.

### S2. Grants see the person

- **The reference.** Extend the existing `actorRef` (`packages/kit-core/src/permissions/internal/abilities.ts:43-47`)
  with an attribute reference, `attrRef('<pluginId>.<key>')`. A missing attribute matches nothing,
  as `actor` already does. A plain `{ partnerId: undefined }` condition must never be used: CASL
  matches it against any subject without that field.
- **The loader.** `ServerPlugin.personAttributes` is declared per offered role and runs only for a
  membership holding one of those roles. Staff requests pay nothing.
- **One place.** The attributes load in the one shared ability builder, so every ability path
  gets them: session, API key (`tenantAuthContext`), agent run, job and MCP (`member-ability.ts`
  and its callers). They do not load in `resolveSession`, which is one statement, not a
  transaction.
- **Failure and staleness.** A loader that throws fails the request closed. A suspended or removed
  organisation returns `{}`, so its people match nothing on the next request.
- `packRules` ships the resolved rules to the UI, never the raw attributes. Row reads still filter
  in SQL: the attribute is a CASL condition and a value for the plugin's query helper, not a
  replacement for `tenantId` filtering or RLS.

### S3. Areas: a second signed-in shell on its own host

**Server.** `ServerPlugin.areas: [{ id, roles: string[] }]`, with the area's hosts bound through
S5.

- An area host serves the app as normal: the SPA from `ASSETS`, `/api`, `/auth` and `/ws`. This
  differs from `publicSites`, which takes a host whole. `/mcp`, `/oauth`, `/auth/cli` and API keys
  answer 404 there.
- The session cookie is `__Host-session`, with no `Domain`, so each host has its own session.
- **The session is pinned to the host's tenant.**
  - On a bound host, `resolveSession` (`packages/kit-core/src/identity/sessions/internal/sessions.ts:166-172`)
    selects `tu.tenant_id = hostTenant` with no fallback: no membership there means no tenant.
  - The auth middleware never rewrites `selected_tenant_id` on a bound host (`auth.ts:140-145`).
  - `establishSession` receives `selectedTenantId` explicitly instead of using `defaultTenantFor`
    (`login.ts:63`).
  - Without this, a removed partner's session would move silently to another tenant.
- **The fence is one global middleware.** It is an `app.use('*')` right after the database
  middleware, keyed on the request host, not per mount: `/ws`, `/api/admin`,
  `/api/invite/:token/accept`, `/auth/select-tenant` and the public mounts resolve the cookie
  themselves (`apps/web/src/api/index.ts:207-245`). It applies to the cookie and to Bearer
  credentials.
  - On an area host: a session whose role is not in the area's `roles` gets 403 `area_forbidden`.
  - On the main host: a session whose role is `external`-based gets 403 on everything except
    signing out and `GET /api/health`. This holds for every external role, with or without an
    area.
- **Origins per host.** The allowed origin for CORS, CSRF and `/ws` is the request's own declared
  origin, the main host's or the area host's, never a union. Today `allowedOrigins` is one global
  set used with credentials. Sibling subdomains are same-site, so a union would give an area page
  credentialed CORS to the main host.
- **Links come from the binding.** Magic-link, invitation and email links today are built from
  `APP_URL` (`magic-link-sign-in.ts:63-67`). They are built from the area's host as bound by S5
  for `(tenantId, area)`, never from the request's host. A staff member approving a partner on
  the main host still sends a link to the partner's area host.
- **OAuth.** Each provider needs the area's callback registered. `SETUP.md` gets a step for it.
- **Local development.** Cookie naming reads `APP_URL` (`cookies.ts:48-59`), so area hosts in
  development need their own story, for example `*.localhost` names on the dev port.

**UI.** `UiPlugin.areas: [{ id, nav, home, routes, AuthFrame?, brand? }]`.

- `GET /api/health` on an area host reports `area: '<id>'`. `createKitUi` then mounts only that
  area's routes inside `Layout`, with the area's nav and its login frame. The kit's own pages
  (settings, members, chat, admin) are not mounted.
- `Layout` takes an optional `nav` prop; today it is fixed at `Layout.tsx:89`. The header keeps
  `UserMenu` (profile and sign-out) and drops `OrgSwitcher`.
- On the main host, `ProtectedRoute` sends an area role to that area's host. This is cosmetic: the
  server fence holds.
- `loginMethods` declare the areas they appear in. The default is the main host only.

### S4. Registration into an existing tenant

- **The call.** `identityFor(c, pluginId).register({ email, role, area?, redirectTo, profile? })`.
  - The tenant comes from the S5 binding of the host or area, never from the plugin. The plugin's
    `signIn` can already assign any role an issuer may map to, `admin` included, which shows why
    the plugin must not choose.
  - The role must be an `external`-based role the calling plugin offers and the app registered.
- **The link.** The kit sends its own magic link, so the kit proves the email. The intent is stored
  as columns on `magic_link_tokens`: `host`, `tenant_id`, `role`, `plugin_id`. That table is already
  single use with a 15-minute TTL, so no separate HMAC is needed. Verify checks that the row's
  host matches the request's.
- **Admission is its own branch.** It is `plugin-registration`, beside `admitUser`'s existing
  branches, and it:
  - never calls `onNoTenant`. That step would join the person as `member` under single tenancy
    (`admission.ts:339-342`), or give them an `owner` workspace under multi (`:357-365`).
  - never promotes a `BOOTSTRAP_ADMIN_EMAILS` address (`:163`, `:176-181`)
  - inserts the membership in the same transaction as the user
  - never changes an existing membership row: a staff member who registers keeps their role.
- **The SSO policy.** `sso_required` for the email's domain refuses registration with the same
  neutral answer.
- **The domain fence.** `ALLOWED_EMAIL_DOMAINS` still applies unless the host's binding opts out.
  The opt-out covers ordinary sign-in on that host too (`admission.ts:145`); otherwise a partner
  could register and never sign in again.
- **No enumeration.** `register` answers the same way whether the email exists, is already a
  member, or is refused. A person who is already a member gets a sign-in link instead.
- **Limits.**
  - Per IP, with Turnstile from the caller.
  - Per recipient, in the same `RECIPIENT_MAIL_MAX` bucket as sign-in (`magic-link-sign-in.ts:120`).
  - A daily cap per tenant.
- **OAuth.** The kit's OAuth sign-in carries the same intent row, so "Register with Google" works.
- **Events.** Emits `kit.member.joined` and `kit.member.left` (with #287).
- **Approval** stays the plugin's business: it keeps its own pending table and calls `register`
  once a staff member approves.

### S5. Tenant-bound hosts

- **v1 is config bound by id, with no table.** A host binds to a tenant id (or the single tenant),
  never a slug: `SITES_HOSTS` and each area's hosts var take `host=<tenantId>[:<siteKey>]`. That
  alone closes the slug-reuse gap at `docs/CONCEPTS.md:4053`. Boot refuses a host claimed twice,
  or one that is the app's own host.
- A deleted tenant's hosts stop resolving, because the id no longer exists.
- **Later.** A `tenant_hosts` table, for tenant-owned hosts through Cloudflare for SaaS custom
  hostnames with verification. Seeding it from config never re-binds an existing host.

### S6. Visitor-aware public sites

- **Opt-in.** `publicSites.visitors: true` per plugin. Only an `external`-based role with no area
  is a visitor. A staff session, a global admin included, is never a visitor: a global admin's
  ability is `manage all`. On a site host a staff session is ignored, and the request is served
  as anonymous.
- **Where the visitor comes from.** It is resolved inside the nested dispatch, from the request the
  router is handed, and never set on the outer context. `dispatcherFor` copies every outer variable
  into the dispatch (`packages/kit-core/src/http/middleware/public-sites.ts:86-92`), so a visitor
  on the outer context would reach the cookie-stripped render that fills the cache (`:409-414`).
  A test asserts the cache-filling path has no visitor.
- **The cache split is narrow.**
  - The router marks a gated page's anonymous answer with a header, and that answer carries
    `Cache-Control: no-cache`. A member's browser then never keeps the teaser after sign-in.
  - Both caches are bypassed only when the cached entry is marked gated and the session resolves
    to a visitor on this host. A junk cookie on an ungated page costs nothing, which keeps the
    owner's rule of no rate limit on page requests.
  - A cache variant never reads credentials. `cache.variant(c.req.raw)` sees the cookie and the
    render does not.
  - `Vary: Cookie` is not used: `isStorable` refuses it (`:243-251`).
- **The plugin's own caches.** The sites R2 snapshot (sites `public/answers.ts:269-304`) skips
  both its read and its write when a visitor is present. Changing a page's access bumps the
  generation of both caches.
- **Sign-in on the site host.**
  - `POST /__auth/request`: email and Turnstile token.
  - `GET /__auth/callback`: shows a confirm form and consumes nothing, which keeps the
    scanner-safe step at `magic-link-sign-in.ts:173`.
  - `POST /__auth/confirm`: consumes the token.
  - `POST /__auth/logout`.
  - All of them follow the form-POST rules: same-origin check, body limit, per-IP rate limit, and
    the declared-path allowlist.
  - Registration forms call `register` (S4) from the plugin's form handler.
- **The site host still answers no** `/api`, `/ws` or `/mcp`.
- **Plugin access decisions.** The sites plugin decides whether to render a page, redirect to
  sign-in, or render a teaser. The kit provides only the visitor and the cache split.

## Security tests each seam ships

- **Hosts.**
  - A magic link minted for host A cannot be redeemed on host B.
  - A main-host session never works on an area or site host, and the reverse.
  - A removed partner's session resolves no tenant.
- **Cache.**
  - The anonymous request after a signed-in one gets the anonymous body, from both the edge
    cache and R2.
  - A signed-in request with a stale entry renders fresh.
  - `Set-Cookie` never arrives on a cached response.
  - The cache-filling render has no visitor.
- **Registration.**
  - Single and multi tenancy never produce a `member` or `owner` row.
  - A bootstrap admin email is never promoted.
  - An existing staff membership is unchanged.
  - The answers cannot be told apart.
  - The recipient and tenant caps hold.
- **Roles.**
  - An external role reaches nothing in the kit matrix: the members list, invitations, chat,
    documents, agents, MCP, `/auth/cli`, `/ws` and domain grants.
  - It also reaches nothing over a Bearer key or an MCP token.
- **Attributes.** A missing attribute matches nothing on each of the five ability paths.

Each access-control change reports a mutation table (kit-maintainer rule), and S3, S4 and S6 each
get a fresh-agent attacking review before merge.

## Review findings (first draft, all folded in above)

| # | Severity | Finding | Fixed in |
|---|---|---|---|
| 1 | blocker | Registration under `open` joins as `member` (single) or creates an `owner` workspace (multi); bootstrap admin promotion | S4 own branch |
| 2 | blocker | Outer context variables are copied into the cache-filling dispatch | S6 visitor resolved inside dispatch |
| 3 | blocker | The sites R2 snapshot is shared per path | S6 plugin caches |
| 4 | blocker | The session falls back to another tenant's membership | S3 pinned session |
| 5 | blocker | External roles without an area unfenced; CLI keys and MCP open to them | S1 surfaces, S3 fence on `external` |
| 6 | high | `like: 'external'` absent; `invite`/`idp`/`unitGrantsAs` defaults open access | S1 forced properties |
| 7 | high | Staff can list every customer through `TenantMember` | S1 `read ExternalMember` |
| 8 | high | Links built from `APP_URL` or the request host | S3 links from the binding, S4 intent row |
| 9 | high | Attributes reach one of five ability paths; `undefined` condition matches | S2 `attrRef`, shared builder |
| 10 | high | One global origin set | S3 origins per host |
| 11 | medium | Attribute cost on every request | S2 per role |
| 12 | medium | The fence cannot be per mount; `/ws` nudges reach externals | S3 global fence, S1 `/ws` |
| 13 | medium | Cache split DoS, teaser stays after sign-in, variant reads cookies; staff visitor contradiction | S6 |
| 14 | medium | Tenant from the plugin, mail caps, SSO policy, domain fence, consuming GET | S4, S6 |

## Open questions

1. May staff preview an area? Options: a separate account, a time-boxed "view as" session, or
   the area admitting `admin` read-only.
2. One person who is both a B2C consumer and a B2B contact of the same tenant: one membership
   holds one role. Options: role precedence, or two roles per membership (a 1.x change to
   `tenant_users`).
3. Does an area host need its own brand config (`APP_NAME` and logo per area), or does the plugin
   pass a brand?
4. S6's `/__auth/*`: a fixed kit prefix, or declared by the plugin like its form paths?
5. The reviewer suggested a v1 area under a path on the main host (`/portal/*`), which avoids
   host-aware OAuth, email, CORS and CSRF. The owner chose hosts from day one, so this plan keeps
   hosts. A path area remains possible later as a cheaper mode.

## Not in scope

Paid tiers and billing. Tenant-owned custom domains. SAML or OIDC for an outside company's own IdP
(the sso plugin can do it once S3 exists). Linked tenants (rejected).
