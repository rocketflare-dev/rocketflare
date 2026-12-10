---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Accepting an invitation into a suspended organisation is refused with 403 `tenant_suspended` before anything is written, instead of writing the membership and then refusing.

- `acceptInvitation` reads the organisation's status inside its transaction (`FOR SHARE`) and refuses a non-active one first: no membership, no `accepted_at`, no session selection, no `member.joined`, no notifications; the invitation stays pending.
- `hasPendingInvitation` skips invitations into a non-active organisation, so `SIGNUP_MODE=invite_only` does not admit an account on one.
- `listPendingForEmail` no longer lists them to the invitee.
- Suspension still does not revoke pending invitations: they work again once the organisation is reactivated.
- `docs/CONCEPTS.md` adds invitations to the suspension rule.

## How to apply

- Take the release.
- An app that edited `packages/kit-core/src/org/invitations.ts` or `packages/kit-core/src/identity/admission.ts` resolves the merge so the status check stays before every write in `acceptInvitation`.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-core pnpm test api packages/kit-core/tests/api/invitations-suspended.test.ts` passes.
- `pnpm gate` passes.
