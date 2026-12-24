# External people: kit seams for partner and member portals

Status: in progress on `kit/external-people`. Target: kit 1.17.0, which ships every seam v1 needs in one minor. The
seams are additive, so nothing here changes a 1.x public row.

This revision was read against `main` at 0caffe4df (1.15.0), on 2026-12-24, so its line numbers are
from then. "Row-level security" below covers what 1.16.0 changed. It replaces the
2026-12-07 design, which had a second SPA shell per host (S3 "areas") and separate `consumers` and
`portal` plugins. The commercial side is `rocketflare-commercial-plugins/docs/plans/consumers-and-portal.md`.
The first app to use it is RocketCRM's partner portal.

## Why

Some people sign in to an app without being its staff:

- **Members (B2C):** people who register on a tenant's public site and see what anonymous visitors
  do not.
- **Organisations' people (B2B):** a partner's, customer's or supplier's staff, who see their own
  firm's records, manage their colleagues and use tools the app offers them.

In the docs both are **external users**, as opposed to staff. CONCEPTS §1 lists the gap: "no
identity for people outside every organisation".

## Settled

- **Tenants are tenants.** An external user holds a membership *in the owner tenant*, under an
  external role. An outside company is a plugin's row, never a tenant. No linked tenants (#280,
  #288).
- **Single tenancy comes first.** RocketCRM and today's sites installs run `TENANCY_MODE=single` with
  row-level security off. Every seam works there with no new required setting, and an app that uses
  none of the seams behaves as before. Multi tenancy is supported by the same code, not a second path.
- **One session kind.** Plugins never write `user_sessions`, cookies or `tenant_users`; the kit
  mints every session.
- **External users live on site hosts.** They sign in on a public site's host and see it there,
  as pages, gated pages and app blocks (see the commercial plan). There is no second kit shell.
  On the app's own host, an external user can only sign out.
- **The kit knows nothing of organisations or tiers.** It gives a visitor and that visitor's
  attributes. Sites defines what a block sees, and the `portal` plugin fills it in.
- **v1 limits:**
  - sign-in by magic link only
  - joining by invitation or registration only, never by email domain
  - no agent runs or chat for external users until S7.

## What is missing today

| Gap | Where |
|---|---|
| A confined role (`AddedRole.confinedTo`) copies `member`'s cells, `read TenantMember` included. `invite`, `idp` and `countsAsMember` are not forced, and a plugin cannot offer a role | `packages/kit-contracts/src/registry/roles.ts:34,70`; `packages/kit-core/src/permissions/roles.ts:348-366`; `.claude/skills/rf-how-do-i/roles.md`, "Known gaps" |
| Staff list every member, so they would list every external user too | `packages/kit-core/src/org/members.ts:63-100` |
| Built (S5): a host binds to a tenant id. Naming the owner by slug still works, deprecated | `packages/kit-core/src/http/internal/public-site-hosts.ts`; CONCEPTS §16 |
| Built (S4): sign-up into an existing tenant, by registration or invitation | `packages/kit-core/src/identity/sign-in/internal/site-access.ts`, `../site-redemption.ts` |
| Built (S4): `magic_link_tokens` carries a host, a tenant, a role and the plugin that asked | `packages/kit-core/src/identity/tables/magic-link-tokens.ts` |
| Built (S4): an external person's link is the bound host's, and its mail names the organisation. Built (S6): the site's own layout | `site-links.ts`, `site-mail.ts` in `packages/kit-core/src/identity/sign-in/` |
| A session falls back to the oldest membership | `packages/kit-core/src/identity/sessions/internal/sessions.ts:84,172-175` |
| Built (S6): a site that declares `visitors` has them. Before, sites dropped `cookie` and `authorization` on the render that fills the cache, and copied every outer variable into it | `packages/kit-core/src/http/middleware/public-sites.ts:86-114,252,271-275` |
| Grants and services cannot see anything about the person but `userId` | `packages/kit-core/src/permissions/conditions.ts:31`; `abilities.ts:30-45` |

What already exists and is reused:
- the confined role's fence (`refuseConfinedRole`, `packages/kit-core/src/http/middleware/auth.ts:485-501`), which covers cookies, keys, MCP tokens, `/oauth/authorize`, `/ws`, agent runs and chat
- `tenant_departures` (`admission.ts:142-158`)
- public mounts (`publicCtx`, `memberCan`)
- the development rule that allows a `*.localhost` request's own origin
- the kit's agent budgets.

## Row-level security (since 1.16.0)

Under `TENANCY_MODE=multi` a signed-in request's `db` is limited to its organisation by default;
public routes keep the owner's handle. For the seams:

- **A visitor's render is scoped.** When S6 resolves a visitor, the nested dispatch gets
  `tenantDatabase(db, <the host's tenant>)`. The outer context and the render that fills the cache
  keep the handle they have today.
- **Registration crosses organisations on purpose.** Finding a user by email, and reading or
  writing `magic_link_tokens`, need the owner's handle. Each use carries a comment saying why, and
  the tenant is always the host binding's.
- **A missing `asDatabaseOwner` shows as missing rows, not an error**, so S1′, S4 and S6 run their
  security tests under `multi` with `enforce`, and under `single` with `off`, where the `tenantId` and
  role filters must hold by themselves.
- **New columns and tables** keep `tenantIsolation()`, or their reason in `RLS_EXCLUDED_TABLES`.

## The seams

1.17.0 builds S1′, S5, S4, S6 and S2-lite. Each slice lands with its CONCEPTS known-gaps change, a
porting-note fragment, `docs/plugin-api.md`, ledger rows and a mutation table. S1′, S4 and S6 each
get a fresh-agent attacking review before merge.

### S1′. External roles, built on the confined role (#358)

- **`external: true` on `AddedRole`.** It is a flag, not a third `RoleBase`, so `MembershipRole`
  is unchanged.
  - An external role starts from an empty matrix. Its only core cell reads the tenant's name and
    brand.
  - It forces `confinedTo: []`, `invite: false`, `idp: false` and `countsAsMember: false`, and
    `checkMatrix` refuses any other value. Domain grants already skip confined roles.
  - As built, it also forces `seesAllRows: false` and `unitGrantsAs: null`. Without the second, it
    would receive every unit's `member` grants through its `like`. `rank` must be below member's
    100, so accepting a staff invitation raises the person instead of being ignored.
  - The confined fence then holds on the main host: only the session paths and sign-out resolve.
    Keys, MCP tokens, `/oauth/authorize`, `/ws`, agent runs and chat are refused. `/auth/cli` gets
    its own test, because it was never traced.
- **Plugin-offered roles.** A plugin's shared entry may export `roles` (`defineRoles`). Nothing is
  registered until the app adds them to `APP_ROLES`. `plugin add` prints that line, and
  `plugin check` warns when it is missing. As built, each key is `<plugin id>_<name>` and
  `plugin.json` lists them in `roles`, because `check` never evaluates TypeScript.
- **The roster.** `listMembers`, every member picker and `TenantMember` reads leave external users
  out, unless the viewer holds a new cell, `read ExternalMember`. Owners and admins hold it by
  default; `support` does not. As built:
  - A picker sends `GET /api/members?kind=staff`, which leaves them out for admins too. An admin
    needs to see external users on the People page, never when assigning work.
  - Changing or removing one is a 404 for a viewer without the cell. Nobody is given an external
    role by a role change. An admin may change an external user to a staff role through the API; the
    People page does not offer it.
  - `support` is told no name or email of theirs in the activity feed, and neither sees nor counts
    one left in a group. A person who has left is unnamed too, because no role remains to judge by.
    An invitation still answers 409 `already_member`: accepted, since hiding it means lying to
    whoever sent it.
  - None can be put in a group, be an agent run's assignee, or receive its admins' notices through
    a domain grant. The SDK's `provision.listMembers` (SCIM) omits them.
- **Left for later slices.** S4 checks that the role is offered by the calling plugin and is
  external in the app's contracts (`isExternalRoleIn`). S6 resolves a visitor's features and open
  units itself (`openDomainsFor`): the session resolved on the main host carries none.
- **As built after review.** A role the app does not declare is confined to nothing on every
  credential path, so unregistering one never lifts the fence. Its holders are staff to nobody but
  the owners and admins who repair them. An identity provider changes no external row, nor an
  undeclared one it did not write. An undeclared field in `APP_ROLES` is refused. A unit's grant to
  an external role on a core subject is refused on the first request, because a site host has no
  fence behind it. A global admin outranks the role.
- **The only ways in** are `register` (S4), by the plugin that offers the role, and a visitor
  agent (S7), which is the one allowed exception to the agent-run refusal.

### S5. Hosts bound to a tenant id (#362)

Built. A unit names its var in `publicSites.hostsVar`; the kit parses it, and each request on a site host
carries a `PublicSiteBinding { host, tenant, siteKey? }`, where `tenant.by` is `single`, `id` or `unit`.

- **Single tenancy needs no tenant id.** `host` and `host=<siteKey>`, today's `SITES_HOSTS` form, keep
  their meaning for good and bind to the one tenant.
- **Under multi tenancy** an entry may name its tenant: `host=<tenantId>` or
  `host=<tenantId>:<siteKey>`. Only a UUID is read as a tenant id, so a site key is never mistaken
  for one.
- Under single tenancy an entry that names a tenant id is refused: ignoring the id would serve the one
  tenant on a host meant for another.
- A host claimed twice, or the app's own host, is refused, and never stops the app from starting. The gate
  fails on it in either toml. At run time one bad entry makes that unit dormant (503 on its hosts, the
  problem logged), as a bad value does today; between two units the first keeps the host.
- A deleted or suspended tenant's hosts stop resolving. A host bound by id is checked before its router
  runs, one query on a miss and none on a hit; stored pages go because the change moves the kill-switch value
  in the cache key. A deletion does it from `tenant.purge`. Both reach every location within about a minute.
- An owner named by slug (`SITES_OWNER_TENANT`, `resolveOwnerTenant(…, ownerSlug)`) keeps working under
  multi tenancy, with a deprecation row in the ledger. Visitors (S6) and registration (S4) need a
  host bound by id there: `resolvePublicSiteTenant(db, config, binding)` answers null for `unit`, so they
  take their tenant from it and refuse on null. `publicSiteBindingOf(c)` is the request's binding.
- Later: a `tenant_hosts` table for tenant-owned custom hostnames (Cloudflare for SaaS).

### S4. Registration into an existing tenant (#361)

- **The call** is `identityFor(c, pluginId).register({ email, role, redirectTo, profile? })`.
  - The tenant comes from the binding of the host the request arrived on (S5), never from the
    plugin.
  - The role must be an external role that the calling plugin offers and the app registered.
- **The link** is the kit's own magic link. Its intent is stored as columns on `magic_link_tokens`:
  `host`, `tenant_id`, `role` and `plugin_id`. The row is single use, with a 15-minute expiry, and
  verifying it checks the host.
- **Inviting is a second call**, `identityFor(c, pluginId).invite({ email, role, host, redirectTo })`,
  because staff invite from the app's own host, where no site host is bound.
  - The tenant is the signed-in caller's. `host` must be a site host bound to that tenant.
  - The role rules are `register`'s. The plugin checks who may invite; the kit refuses a caller with
    no session in that tenant.
  - It writes the same intent row, with the lifetime of the kit's staff invitations instead of 15
    minutes, so an invited person gets one mail and one link. The plugin can revoke it.
  - The answer may name the outcome, since the caller is staff or an organisation's admin, but an
    organisation's admin is never told whether the address already has an account.
- **Admission is its own branch.** It:
  - never calls `onNoTenant`, and never promotes a `BOOTSTRAP_ADMIN_EMAILS` address
  - respects `tenant_departures`
  - inserts the membership in the same transaction as the user
  - never changes an existing membership, so a staff member who registers keeps their role.
- **Policy.** `sso_required` refuses registration with the same neutral answer as any other
  refusal. `ALLOWED_EMAIL_DOMAINS` applies unless the host's binding opts out, and that opt-out
  covers sign-in on that host too.
- **Abuse.** Every answer looks the same; a person who is already a member gets a sign-in link.
  The limits are per IP (with the caller's Turnstile), the shared `RECIPIENT_MAIL_MAX` bucket, and
  a daily cap per tenant.
- **Links come from the binding.** Every visitor-facing link is built from the bound site host,
  never `APP_URL` or the request's `Host`.
- **Events.** `kit.member.joined` and `kit.member.left` (#287).
- **Leaving.** Removing an external user's membership goes through the kit, which ends their
  sessions and writes `tenant_departures`.

As built:

- **The columns are `intent_host`, `intent_tenant_id`, `intent_role`, `intent_plugin_id`**, with `intent_kind`
  (`register`, `invite` or `sign_in`), `intent_invited_by_user_id`, `intent_invited_as`, `intent_profile` and
  `intent_profile_nonce_hash`. The table is excluded from
  row-level security, and the kit's check refuses a `tenant_id` column on an excluded table.
- **Neither kind of link can be used as the other.** What is stored for an intent is `site:<hash>`, which is no
  hash of anything, so the main host's lookup cannot find it whatever is posted, even in the previous Worker version while a
  deploy rolls out. Both lookups also
  check `intent_kind`.
- **Any refusal leaves the link unused**: only a redemption that succeeds consumes it. Everything checked at sending is
  checked again (host, tenant, role, plugin, address policy, inviter), and the tenant, person and membership rows are locked.
- **The answer to `register` is sent before anything about the address is read.** The work is deferred, and the log
  carries a reason, the tenant and the host, never the address.
- **`profile`** is a JSON object of at most 4 KB, stored on the link and cleared when it is used. The plugin gets it in
  `hooks.onExternalMemberAdmitted(tx, event)`, INSIDE the transaction that writes the membership: a throw rolls everything back.
  It is dropped for somebody who is already a member. `tx` is limited to the organisation (`asTenant`,
  `kit-core/src/db/client.ts`); with row-level security off, the plugin's own filter is all there is. An invited member who holds
  another plugin's role is not reported.
- **A profile belongs to the browser that typed it.** Anybody can register anybody's address, and the owner's click would
  admit what a stranger wrote. `register` answers a `profileNonce`; its hash is on the link, and a redemption without it
  admits the person and drops the profile.
- **Departures.** A registration never undoes one. An invitation sent after it does, as a staff invitation does today.
  A link of either kind from before it is refused.
- **An external account is not an admission.** Redemption marks an account it creates `users.external_only`, cleared by every
  write of a staff membership. While it is set, `SIGNUP_MODE` treats the person as a stranger at sign-in, once they hold no
  membership, and they found no organisation unless sign-up is open.
- **Inviting.** Staff are told `already_staff`, `blocked` or `oidc_only` of a member here, and `sso_required` of a domain; of
  any other account, nothing. An external caller gets the same answer for every address. The mail is sent and redemption
  refuses it. Staff's invitations count against the staff limits; an external caller's against smaller ones of their own,
  and one address gets three a day from an organisation's external callers together. Past that nothing is sent, nobody is told,
  and an earlier link of the same caller stands and is answered again.
- **An invitation is as good as its sender's role.** The kit cannot ask the plugin whether they may still invite, so it keeps
  the role they invited as: a lower one, or one the app no longer declares, ends it.
- **`endMembership({ userId })`** is a third call, for the plugin whose role the person holds; the People page's removal takes the
  same path. For anybody who is not staff, sessions selected to the tenant are deleted and API keys there revoked. For
  staff only their links are new; the rest is as it was.
- **`invite` takes a `description`**, for a portal whose people belong to different firms. Its characters
  are normalised and held to a list, so names in any script stay and quotation marks, pictures and blanks do not. Text that a
  mail program would link is broken up rather than refused, because a firm may be called Booking.com. The page a link opens
  now reads the link, and a link that does not work gets the page of one with no description.
- **Deleting an account.** `provisionFor(ctx, id).deleteFormerExternal({ tenantId, userId })`, on the cookie-free half so that
  a `kit.member.left` handler can call it after a removal on the People page. The row is locked for the whole decision.
  - It stays for a person who is a member anywhere, was ever staff, is a global admin, is blocked (the block is on the
    row), has a staff invitation or an access request waiting, or owns a stored file (`files` cascades, and the file may be the
    organisation's). A table of the app's own that cannot lose the person keeps the account too, as does a departure key that
    no longer opens.
  - "Ever staff" is `users.external_only`, which every writer of a staff membership or the platform role clears, and
    every ending of one: an app's own code writes memberships too. `let-in-writers.test.ts` holds the kit's to it.
  - Sending or resending a staff invitation locks the account first, so one never crosses a deletion.
  - The log of every organisation the person left keeps its rows and loses the address (`metadata`, null), in rows about a
    person or an invitation. An organisation that only ever invited them keeps its record. Inviting an outside person
    writes no activity row, so there is nothing to mask there.
  - The person's links and decided access requests go with the account; an invitation that still stands does not. The count
    of outside invitations to an address stays, under a keyed hash, so deleting an account does not start a new count.
  - The answer is a boolean: the reason can lie in another organisation.
  - **The departure is an HMAC of the address under a random key per organisation**, sealed with `OAUTH_ENCRYPTION_KEY`.
    Hashing with that key itself would lose every departure when it is rotated, because no hash can be made again without the
    address. With the key unreadable, nobody registers there and an invitation still works.
- **Events.** No member event existed. The activity types `member.joined` and `member.removed` did, and are reused.
  `kit.member.joined` and `kit.member.left` are emitted for external people only, after the commit, best effort.
- **The domain fence's opt-out is `PUBLIC_SITE_ANY_EMAIL_HOSTS`**, a list of hosts, not part of a plugin's
  declaration: relaxing the deployment's own fence is the deployment's decision. It needs no setting when the fence is unset.
- **The daily cap** is `REGISTRATION_EMAILS_PER_TENANT_PER_DAY`, 200 by default. Every registration counts, before the
  address is read: counting only those that will be mailed would say who has an account. So a day used up sends a member
  who registers nothing either, while signing in never counts, and a flood cannot lock members out.
- **Logs.** With no sender, or a sender that fails, a site link's recipient, subject and URL are logged in development alone.
- **For S6:** `POST /__auth/request` calls `requestSiteSignIn`, `POST /__auth/confirm` calls `redeemSiteLink` and
  mints the pinned session from its answer, and `SITE_LINK_PATH` is where mail points. Its renderer replaces
  `siteLinkEmail`. An organisation's admin who invites from a site host needs the visitor as `invite`'s caller, which
  today is `c.get('auth')` alone. What S6 must hold to is in its own section.

### S6. Signed-in visitors on site hosts (#363)

- **Opt-in.** `publicSites.visitors: true`. Only an external role is a visitor. A staff session,
  a global admin included, is ignored on a site host and served as anonymous.
- **A session pinned to the host.** Each site host has its own `__Host-` cookie. On a bound host,
  `resolveSession` selects the host's tenant's membership, with no fallback, so a removed partner's
  session resolves no tenant.
- **Where the visitor is resolved.** Inside the nested dispatch, from the request the router
  receives, never on the outer context. `dispatcherFor` copies outer variables into the render
  that fills the cache, and a test asserts that render has no visitor.
- **The cache split stays narrow:**
  - the router marks a gated answer for an anonymous visitor, and that answer carries `no-cache`
  - caches are bypassed only for a marked entry when a visitor is present on this host. A junk cookie
    costs one indexed query on a marked page or a 404, and nothing on any other stored page; accepted,
    so page requests keep no rate limit
  - a variant never reads credentials
  - no `Vary: Cookie`
  - no `Set-Cookie` on a cached answer.
- **Sign-in on the site host:**
  - `POST /__auth/request` takes an email and a Turnstile token
  - `GET /__auth/callback` shows a confirm form and consumes nothing
  - `POST /__auth/confirm` consumes the token
  - `POST /__auth/logout`
  - all of them follow the form-POST rules: a same-origin check, the body limit, a per-IP rate
    limit, and the declared-path allowlist
  - the prefix is fixed by the kit.
  - v1 is magic link only. The per-host `redirect_uri` and flow cookie are built now, so Google
    and Microsoft on a site host need no rework of sessions.
- **Visitor-aware form POSTs.** A plugin's declared form handler receives the visitor.
- **Visitor mail.** A site host's declaration supplies a mail renderer for its visitors' mail:
  - It receives typed content (`{ kind, url, expiresIn, inviter?, org? }`) and owns the layout
    and wording. Without one, the kit's shell is used.
  - The From display name may change, but the address stays `EMAIL_FROM`'s.
  - Tests pin that visitor mail never says `APP_NAME` and never links to `APP_URL`.
- **The site host still answers no** `/api`, `/ws` or `/mcp`.
- **Required, from the review of S4:**
  - On every request, check again that the membership exists in the host's tenant, that its role is external, and
    that the plugin that offers it is on. The session row alone proves none of them.
  - Removing a person deletes their host-pinned sessions, whatever tenant the session row selects.
  - A link is consumed only by a same-origin POST, protected against login CSRF: nobody can sign a visitor in to an
    account that is not theirs.
  - The callback is `no-store` and `no-referrer`, and never cached by any layer. A token is never logged, request
    logs and traces included.
  - One refusal page for every reason. The log carries `redeemSiteLink`'s code and no address.
  - Turnstile is checked first. Nothing is queried after `register`, whose own deferred work would otherwise show in
    the answer's timing.
  - `invite` from a site host gets its caller from the visitor the server resolved, never from what the page sent.
  - `register`'s `profileNonce` goes into a `__Host-` cookie on the site host (`HttpOnly`, `Secure`, `SameSite=Lax`, 15
    minutes), set whatever the address is. `POST /__auth/confirm` passes it to `redeemSiteLink` and clears it.
- **The generation is never served stale to a gated page.** After idling, an isolate may answer one
  request from its last generation while it refreshes. A declaration can ask for a fresh read, so a
  page just restricted is not answered from an old copy.
- **Testkit:** `visitorAs({ role, attrs? })` creates a real signed-in visitor on a site host, and a
  helper sends requests as them. The kit knows nothing of organisations or blocks, so sites builds
  `renderBlock` and its org-isolation check on these, and portal adds the organisation.

As built:

- **`visitors` is `true` or `{ verify?, mail? }`.** The kit has no Turnstile check, so the site supplies one: `verify` runs
  first and anything but `true` refuses. `mail` is the renderer; the From name is the organisation's unless it says otherwise.
  Visitors stay off when the app registered no external role, or the host's binding is `unit`.
- **The session** is a `user_sessions` row with `site_host`, stored as `site:<hash>`, so the main host's lookup cannot find it, in
  the previous Worker version either. One query per request checks the host, the host's tenant, the expiry, the tenant's
  status, a block, the platform flag and the membership; the role must be external, and offered by a unit that is on.
- **The mark is `PUBLIC_SITE_BY_VISITOR_HEADER`** (`@rocketflare/kit-sdk/public`), and the kit strips it from every answer. The
  router is always asked anonymously first, with no visitor. Only when that answer is marked, or `no-store` or `private`, is the
  session read and the router asked again. An unmarked copy is served to anybody with no query.
- **Every 404 is `no-store` on a site with visitors**, whatever the router says, so a gated page is not told from a missing one by
  its headers or its cost. Each is an anonymous render on every request, because nothing is stored.
- **A visit has a database client of its own**, for the session, the attributes and the render. The anonymous render of the same
  request may still be running (a streamed body, a deferred copy), and one client would share what `rememberForRequest` holds.
  A signed-in page that misses the cache therefore uses two connections, a marked hit one. The two renders still share the
  request's logger and tracer, which a router only writes to, and `c.env` and the execution context, which are the isolate's
  and the invocation's.
- **Turned off means no signing in.** With the site's unit off, `/__auth/request`, the callback and `confirm` refuse; signing out
  still works. With every plugin that offers the person's role off, no link is sent and none is redeemed, on the usual pages.
- **A site with visitors answers no cross-origin read**, `APP_URL`'s included. Other sites are unchanged.
- **A fresh generation is not an option**: declaring `visitors` implies it, so a site cannot forget it.
- **A form from another origin arrives anonymous** instead of being refused, because sites accept embedded forms today. The
  `/__auth/*` posts refuse it. A `no-referrer` page may send `Origin: null`, so `confirm` also accepts an unknown origin with the
  flow nonce, which is in the form and in a `__Host-` cookie.
- **The kit sets the `profileNonce` cookie itself** when a router called `register`. A plugin still gets the value and can ignore it.
- **`invite`, `revokeInvitation` and `endMembership` take the visitor from the kit's own record of the request**, never from
  `c.get('auth')`, which is ignored on a site host.
- **`signOutEverywhere()`** takes nobody's id: only the visitor the kit resolved, so a form cannot name somebody else.
- **In development over http** the cookies take the names `cookieJar` already gives the app's own. Deployed ones are unchanged.
- **`visitorAs(db, { role, tenantId, host, attrs? })`** takes the database, the tenant and the host as well.
- **Accepted:** pressing Continue on somebody else's link signs the presser in as them. The page says
  to continue only with a link one asked for, and names the account that would be replaced, never the link's own.

### S2-lite. Attributes on the visitor (#359, first half)

- `ServerPlugin.personAttributes` is declared per offered external role. It runs once per visitor
  request, and only for those roles, so staff requests pay nothing.
- It is attached to the visitor (`visitor.attrs`), never to CASL. Blocks and their services scope
  with it.
- A loader that throws fails the request closed. A suspended or removed organisation returns `{}`.
- As built: `personAttributes: { [role]: (ctx: { db, config, logger }, person) => Promise<Record<string, unknown>> }`, plugins
  only. The kit's gate fails when a key is not a role the plugin offers. The `{}` above is for the
  plugin's own organisation, a partner's firm; a suspended tenant has no visitor at all, so its loader is not reached.
- **Later, the full S2:** `attrRef('<pluginId>.<key>')` in CASL conditions, which every ability
  path would load. It is needed only if external users ever reach ability-checked routes.

## Later seams

- **S6b. A visitor API for app blocks**, built with sites 1.2:
  - cookie-authenticated JSON under `/__blocks/<key>/*` on a site host, and nothing else
  - a same-origin check plus a required custom header, no CORS
  - the body limit, a per-visitor rate limit
  - never cached
  - refused to anonymous callers unless the block declares otherwise.
- **S7. Visitor agents:**
  - `defineVisitorAgent({ key, audience, tools, knowledge, budget })`
  - Tools are an explicit allowlist of `defineVisitorTool`s, which get the visitor context; a
    staff tool is refused by type.
  - Only knowledge collections marked visitor-visible are reachable.
  - Budgets run per visitor-day and per org-day.
  - The run's requester is the visitor, recorded in the normal agent-run audit. This is the only
    path on which a requester may be an external user.
  - Never staff knowledge, app data outside the tools, or MCP.
  - The chat UI is an app block island using `streamChat`.
- **S3. Areas** (#360): a second kit SPA shell on its own host. It is parked. App blocks cover
  what the portal needs, and S3 returns only if a portal needs the kit's own screens.
- **Google and Microsoft sign-in on site hosts.** This needs each host's callback registered,
  and S4's intent carried through OAuth.
- **Verified domains:** "request to join" for an organisation by verified email domain, always
  with the org admin's approval (in the commercial plan).

## Security tests each seam ships

- **Hosts:**
  - a link minted for host A cannot be redeemed on host B
  - a main-host session never works on a site host, and the reverse
  - a removed external user's session resolves no tenant.
- **Cache:**
  - the anonymous request after a signed-in one gets the anonymous body, from the edge cache and
    from the plugin's R2 copy
  - a stale entry never answers a visitor
  - `Set-Cookie` never arrives on a cached answer
  - the render that fills the cache has no visitor.
- **Registration:**
  - single and multi tenancy never produce a `member` or `owner` row
  - a bootstrap admin email is never promoted
  - an existing staff membership is unchanged
  - a departed account is not readmitted silently
  - the answers cannot be told apart
  - the recipient and tenant caps hold.
- **Roles.** An external role reaches nothing in the kit matrix: the members list, invitations,
  chat, documents, agents, MCP, `/auth/cli`, `/ws` and domain grants. That holds over a session, a
  key and an MCP token.
- **Mail.** Visitor mail never names `APP_NAME` and never links to `APP_URL`.
- **Attributes.** A throwing loader fails closed, and staff requests never run it.

## Review findings carried from the first draft

The 2026-12-07 draft's attacking review found five blockers. Each one still applies to this
design and is answered here:

| Finding | Answered by |
|---|---|
| Registration under `open` joins as `member`, or creates an `owner` workspace; bootstrap promotion | S4's own branch |
| Outer context variables are copied into the dispatch that fills the cache | S6: the visitor is resolved inside the dispatch |
| The sites R2 snapshot is shared per path | The commercial plan: R2 is skipped for visitors |
| The session falls back to another tenant's membership | S6: the session is pinned to the host |
| External roles unfenced; CLI keys and MCP open to them | S1′: built on the confined fence, with `confinedTo: []` |

Two others carry over: staff listing every customer through `TenantMember` is answered by S1′'s
`read ExternalMember`, and links built from `APP_URL` are answered by S4's binding links and S6's
mail.

## Not in scope

- paid tiers and billing
- tenant-owned custom domains
- an outside organisation's own IdP (the sso plugin, later)
- linked tenants (rejected).
