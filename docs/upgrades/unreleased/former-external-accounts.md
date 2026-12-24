---
breaking: false
migrations:
  - "`tenant_erased_departures` and `tenant_departure_keys`, two new tables, each with its tenant isolation policy"
areas: [auth, plugins, members, db, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./db/client#CoreSchema
    change: compatible
  - row: kit-core/./unit#createKitCoreUnit
    change: compatible
  - row: kit-sdk/./identity#PluginIdentity
    change: compatible
  - row: kit-sdk/./identity#PluginProvision
    change: compatible
  - row: kit-ui/./display/activity-words#activitySentence
    change: compatible
---

## What changed

A plugin can delete the account of an outside person who has left, and the address still cannot register itself back in.

- `provisionFor(ctx, id).deleteFormerExternal({ tenantId, userId })`, which keeps the account while anything needs it.
  `.claude/skills/rf-plugin/reference.md`, "Identity and SSO"
- The organisations the person left keep a keyed hash of the address. It needs `OAUTH_ENCRYPTION_KEY`; without the
  key nothing is deleted
- The person's sign-in links and decided access requests go with the account. The activity log of
  each organisation they left keeps its lines and loses the address: "Ana invited someone". The email outbox and staff
  invitations that are over keep an address as long as they did before, as does the log of an organisation that only
  invited them
- Sending a staff invitation, or sending it again, locks the invited address's account, if it has one, until it is written
- A nightly task, `resealDepartureKeys`, moves the hashes' keys to a new `OAUTH_ENCRYPTION_KEY`
- The activity log says "someone" instead of "system" for what was done by a person it no longer names
- Nothing is deleted unless a plugin asks. An app that has deleted nobody signs people in as before

## How to apply

- Run `pnpm db:generate` then `pnpm db:migrate`, before deploying: the migration creates two tables, which the Worker
  version still running ignores. <!-- applies: always -->

## Conflicts to expect

- `packages/kit-core/src/identity/admission.ts` → a first sign-in under `SIGNUP_MODE=open` also asks for a departure → take
  the kit's and re-make the app's edit.
- `packages/kit-core/src/org/invitations.ts` → `createInvitation` and `resendInvitation` lock the account first → take the
  kit's and re-make the app's edit.
- `packages/kit-core/src/org/end-membership.ts` → ending a staff membership records that the person was staff → take the
  kit's and re-make the app's edit.
- `apps/web/src/ui/pages/Activity.tsx` → the actor's fallback word → take the kit's line.

## Verify

- `pnpm gate` passes.
