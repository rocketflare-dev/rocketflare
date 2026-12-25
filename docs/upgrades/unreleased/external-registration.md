---
breaking: false
migrations:
  - "`magic_link_tokens` gains nine nullable columns, two foreign keys, an index and a check; `users` gains `external_only`, false for everybody"
areas: [auth, plugins, members, db, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/agents#KIT_EVENTS
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-core/./identity/tables/users#users
    change: compatible
  - row: kit-core/./org/tenant-admin#createTenantAs
    change: compatible
  - row: kit-core/./schema#magicLinkTokens
    change: compatible
  - row: kit-core/./schema#users
    change: compatible
  - row: kit-core/./units/units#UnitHooks
    change: compatible
  - row: kit-sdk/./emit#EventName
    change: compatible
  - row: kit-sdk/./emit#EventPayload
    change: compatible
  - row: kit-sdk/./identity#PluginIdentity
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-sdk/./schema-symbols#users
    change: compatible
  - row: kit-testkit/./fixtures/auth#createTestGlobalAdmin
    change: compatible
  - row: kit-testkit/./fixtures/auth#createTestTenantWithUser
    change: compatible
  - row: kit-testkit/./fixtures/auth#createTestUser
    change: compatible
  - row: kit-testkit/./integration#createTestGlobalAdmin
    change: compatible
  - row: kit-testkit/./integration#createTestTenantWithUser
    change: compatible
  - row: kit-testkit/./integration#createTestUser
    change: compatible
---

## What changed

A plugin can register outside people on its public site, or invite them, under an external role it offers.

- `identityFor(c, id)` gains `register`, `invite`, `revokeInvitation` and `endMembership`, and a plugin the hook
  `onExternalMemberAdmitted`. `.claude/skills/rf-plugin/reference.md`, "Identity and SSO"
- `provisionFor(ctx, id).endExternalMembership({ tenantId, userId })` ends such a membership from a job
- New events `kit.member.joined` and `kit.member.left`, for external people only
- Removing somebody whose role is external, or is one the app no longer declares, now deletes their sessions for that
  organisation and revokes the API keys they made there. Removing anybody else is unchanged
- Removing a member whose role changes while the removal runs now answers 409 `membership_changed` and removes nobody
- An account made by a public site's link is not an admission to the app: under `invite_only` or `approval` its owner
  signs in and founds an organisation only once something makes them staff. Existing accounts are unaffected
- The activity log and the home page tell a reader without `read ExternalMember` neither whose a row about an external
  person is nor their role. In an app with external roles that covers people who have left, too
- Accepting an invitation twice at once no longer answers a 500
- Optional vars: `PUBLIC_SITE_ANY_EMAIL_HOSTS` (site hosts where `ALLOWED_EMAIL_DOMAINS` does not apply;
  the refusal staff see and `pnpm preflight` name the value to set),
  `REGISTRATION_EMAILS_PER_TENANT_PER_DAY` (200), `EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY` (20) and
  `EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY` (200)
- An app that offers no external role signs in, invites and removes people as before

## How to apply

- Run `pnpm db:generate` then `pnpm db:migrate`: two new tables, and nullable or defaulted columns on `users`,
  `user_sessions`, `magic_link_tokens` and `email_outbox`. Migrate before deploying; the Worker version still running
  ignores them. <!-- applies: always -->
- With `ALLOWED_EMAIL_DOMAINS` set, list each public site host that outside people sign in on in
  `PUBLIC_SITE_ANY_EMAIL_HOSTS`, in both tomls and `.dev.vars`: without it they are refused there.
  <!-- applies: grep apps/web/wrangler*.toml ^ALLOWED_EMAIL_DOMAINS\s*=\s*"[^"] -->

## Conflicts to expect

- `packages/kit-core/src/org/members.ts` → the end of `removeMember` moved to `org/end-membership.ts` → take
  the kit's and re-make the app's edit there.
- `packages/kit-core/src/org/invitations.ts` → the lifetime, cooldown and daily counters moved to
  `email/invitation-limits.ts` → take the kit's and re-make the app's edit there.
- `packages/kit-core/src/http/middleware/public-sites.ts` → reading the units' host claims moved to
  `middleware/public-site-claims.ts` → take the kit's and re-make the app's edit there.

## Verify

- `pnpm gate` passes.
