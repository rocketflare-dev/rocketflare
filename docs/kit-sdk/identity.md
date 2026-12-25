# `@rocketflare/kit-sdk/identity`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/identity.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`identityFor(c, pluginId)` — how a plugin signs a person in and provisions memberships without touching `user_sessions`, cookie flags, sign-up rules or `tenant_users` itself.

**Functions:** [`identityFor`](#identityfor) · [`provisionFor`](#provisionfor) · [`resolveOwnerTenant`](#resolveownertenant)

**Interfaces:** [`ExternalInvitation`](#externalinvitation) · [`ExternalRegistration`](#externalregistration) · [`InviteExternalInput`](#inviteexternalinput) · [`PluginDeprovisionResult`](#plugindeprovisionresult) · [`PluginIdentity`](#pluginidentity) · [`PluginIdentityUser`](#pluginidentityuser) · [`PluginLoginMethodDeclaration`](#pluginloginmethoddeclaration) · [`PluginMember`](#pluginmember) · [`PluginProvision`](#pluginprovision) · [`PluginSignInInput`](#pluginsignininput) · [`RegisterExternalInput`](#registerexternalinput) · [`SsoRequirement`](#ssorequirement)

**Types:** [`IdpAppRole`](#idpapprole)

## ExternalInvitation

interface.

```ts
interface ExternalInvitation
```

- `invitationId: string` — Keep it beside the plugin's own row.
- `expiresAt: Date`

## ExternalRegistration

interface.

What `register` answers, the same whoever has the address.

```ts
interface ExternalRegistration
```

- `profileNonce: string` — Proof that this browser filled in the form, without which the link's `profile` is dropped.

## identityFor

function.

Both halves, bound to this request and this plugin's namespace.

```ts
function identityFor(c: AppContext, pluginId: string, sso?: SsoCheck): PluginIdentity
```

## IdpAppRole

type. Declared in `packages/kit-contracts/src/identity/internal/idp.ts`.

An app role an issuer role may map to.

```ts
type IdpAppRole = Exclude<RegisteredRole, 'owner' | 'support'>
```

## InviteExternalInput

interface.

`identityFor(c, id).invite(…)`.

```ts
interface InviteExternalInput
```

- `email: string`
- `role: string` — As in RegisterExternalInput.
- `host: string` — The public site host they will sign in on, which must be bound to the caller's organisation.
- `redirectTo?: string | null`
- `description?: string | null` — What the invitation is for, in a few words.

## PluginDeprovisionResult

interface.

What `provision.deprovision` did in the tenant.

```ts
interface PluginDeprovisionResult
```

- `removed: boolean` — An `idp` membership was removed by this call (`false` on a repeat).
- `sessionsEnded: number` — Sessions deleted.
- `blocked: boolean` — The person's account is blocked after the call.
- `retained: { role: MembershipRole; source: MembershipSource } | null` — A `manual` / `owner` / `support` membership the IdP does not own, left as is; else null.

## PluginIdentity

interface.

`identityFor(c, pluginId)`.

```ts
interface PluginIdentity
```

- `signIn(input: PluginSignInInput): Promise<Response>` — Finish a sign-in the plugin's IdP proved.
- `provision: PluginProvision`
- `register(input: RegisterExternalInput): Promise<ExternalRegistration>` — Mail the person a link that confirms their address and joins them to the organisation this request's PUBLIC SITE HOST is bound to.
- `invite(input: InviteExternalInput): Promise<ExternalInvitation>` — Invite somebody, from any page the caller is signed in on; the organisation is the caller's.
- `revokeInvitation(input: { invitationId: string }): Promise<boolean>` — End an invitation this plugin sent in the caller's organisation; `false` when it was used, ended or never theirs.
- `endMembership(input: { userId: string }): Promise<void>` — Remove an external person from the caller's organisation, or let them leave.
- `signOutEverywhere(): Promise<void>` — On a public site host.

## PluginIdentityUser

interface.

A person as this module answers them.

```ts
interface PluginIdentityUser
```

- `id: string`
- `email: string`
- `name: string`
- `emailVerified: boolean`
- `blocked: boolean`

## PluginLoginMethodDeclaration

interface. Declared in `packages/kit-core/src/identity/sign-in/internal/plugin-login-methods.ts`.

What a plugin declares; the host namespaces `id` as `<plugin id>:<id>` on the wire.

```ts
interface PluginLoginMethodDeclaration
```

- `id: string` — Unique within the plugin.
- `label: string` — The button text.
- `startPath: string` — Under `/api/hooks/<plugin id>/`; a GET the browser navigates to.
- `askEmail?: boolean` — Ask for the email first and send it as `?email=` (home-realm discovery).
- `errors?: Readonly<Record<string, string>>` — Login-page copy for the `?error=` codes this method's routes redirect to `/login` with, keyed `<plugin id>.<name>` (lower-case, digits, `_`).

## PluginMember

interface.

One row of `listMembers`.

```ts
interface PluginMember
```

- `userId: string`
- `email: string`
- `name: string`
- `role: MembershipRole`
- `source: MembershipSource`
- `joinedAt: Date`
- `blocked: boolean`

## PluginProvision

interface.

Tenant-explicit user and membership writes with no session.

```ts
interface PluginProvision
```

- `findUser(by: { subject: string } | { email: string }): Promise<PluginIdentityUser | null>` — By the plugin's own subject, or by email (case-insensitive).
- `upsertUser(input: { subject: string email: string name?: string | null emailVerified: boolean linkByEmail?: boolean }): Promise<PluginIdentityUser>` — Create the person (with a link, without a session) or refresh their name and link.
- `setMembership(input: { tenantId: string userId: string role: IdpAppRole }): Promise<{ role: MembershipRole; source: MembershipSource }>` — Give the person an `idp` membership with `role`; an `owner` or `support` row is left as is.
- `removeMembership(input: { tenantId: string; userId: string }): Promise<boolean>` — The MEMBERSHIP only — the IdP no longer grants this tenant (a role mapping or group change).
- `deprovision(input: { tenantId: string; userId: string }): Promise<PluginDeprovisionResult>` — A leaver (SCIM `active: false`, gone from the directory).
- `listMembers(input: { tenantId: string }): Promise<PluginMember[]>` — Every member of the tenant, oldest first, with `source` — what a SCIM `GET /Users` lists.
- `endExternalMembership(input: { tenantId: string; userId: string }): Promise<boolean>` — Remove an external person from `tenantId` where no person signed in asks for it.
- `deleteFormerExternal(input: { tenantId: string; userId: string }): Promise<boolean>` — Delete the account of an external person who has left `tenantId`, once nothing needs it.

## PluginSignInInput

interface.

What a plugin's IdP proved about the person, handed to `signIn`.

```ts
interface PluginSignInInput
```

- `subject: string` — The person's stable id at the plugin's IdP, namespaced by the plugin (`<connection>|<id>`).
- `email: string`
- `emailVerified: boolean` — `false` is refused (`/login?error=email_unverified`).
- `linkByEmail?: boolean` — Has the plugin proved this IdP speaks for the email's domain (a DNS-verified domain on the connection)? Needed for any sign-in that is not already linked, and it is what lets one attach to an EXISTING account with that email or create a NEW one.
- `connectionId?: string` — The connection this assertion came through.
- `name?: string | null`
- `avatarUrl?: string | null`
- `tenantId?: string` — The tenant the IdP speaks for — proved by the CALLER.
- `role?: IdpAppRole`
- `redirectTo?: string | null` — A same-origin path to land on (`safeRedirectPath`), default `/`.

## provisionFor

function.

The cookie-free half.

```ts
function provisionFor(ctx: PluginContext, pluginId: string): PluginProvision
```

## RegisterExternalInput

interface.

`identityFor(c, id).register(…)`.

```ts
interface RegisterExternalInput
```

- `email: string`
- `role: string` — One of this plugin's own `shared.roles`, `external: true` and registered in `APP_ROLES`.
- `redirectTo?: string | null` — The path on the site to land on once the link is used; anything but a path is `/`.
- `profile?: Readonly<Record<string, unknown>>` — What else the form asked for.

## resolveOwnerTenant

function. Declared in `packages/kit-core/src/org/internal/tenant-creation.ts`.

The tenant that owns a public surface.

```ts
async function resolveOwnerTenant( db: KitDatabase, config: Pick<CoreConfig, 'TENANCY_MODE'> ): Promise<Tenant | null>
async function resolveOwnerTenant( db: KitDatabase, config: Pick<CoreConfig, 'TENANCY_MODE'>, ownerSlug?: string ): Promise<Tenant | null>
```

## SsoRequirement

interface. Declared in `packages/kit-core/src/identity/sign-in/sso-policy.ts`.

What a plugin's `ssoPolicy` answers for an email whose domain one of its connections claims.

```ts
interface SsoRequirement
```

- `required: true`
- `methodId: string` — One of the plugin's OWN `loginMethods(cfg)` ids (not namespaced).
- `label?: string` — The connection's display name ("Acme SSO") — used in the "use single sign-on" email and logs.
- `connectionId?: string` — WHICH connection claims the address, for a plugin holding several.
- `tenantId?: string` — The organisation whose connection claims the address.
