---
breaking: false
migrations:
  - "`magic_link_tokens` gains seven nullable columns, two foreign keys, an index and a check"
areas: [auth, plugins, members, db, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/agents#KIT_EVENTS
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-core/./schema#magicLinkTokens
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
---

## What changed

A plugin can register outside people on its public site, or invite them, under an external role it offers; the page that finishes the sign-in comes with signed-in visitors.

- `identityFor(c, id)` gains `register`, `invite`, `revokeInvitation` and `endMembership`, and a plugin the hook
  `onExternalMemberAdmitted`. `.claude/skills/rf-plugin/reference.md`, "Identity and SSO"
- New events `kit.member.joined` and `kit.member.left`, for external people only
- Removing somebody whose role is external, or is one the app no longer declares, now deletes their sessions for that
  organisation and revokes the API keys they made there. Removing anybody else is unchanged
- Optional vars: `PUBLIC_SITE_ANY_EMAIL_HOSTS` (site hosts where `ALLOWED_EMAIL_DOMAINS` does not apply) and
  `REGISTRATION_EMAILS_PER_TENANT_PER_DAY` (200)
- An app that offers no external role signs in, invites and removes people as before

## How to apply

- Run `pnpm db:generate` then `pnpm db:migrate`, before deploying: the migration adds nullable columns to
  `magic_link_tokens`, which the Worker version still running ignores. <!-- applies: always -->

## Conflicts to expect

- `packages/kit-core/src/org/members.ts` → the end of `removeMember` moved to `org/end-membership.ts` → take
  the kit's and re-make the app's edit there.
- `packages/kit-core/src/org/invitations.ts` → the lifetime, cooldown and daily counters moved to
  `email/invitation-limits.ts` → take the kit's and re-make the app's edit there.
- `packages/kit-core/src/http/middleware/public-sites.ts` → reading the units' host claims moved to
  `middleware/public-site-claims.ts` → take the kit's and re-make the app's edit there.

## Verify

- `pnpm gate` passes.
