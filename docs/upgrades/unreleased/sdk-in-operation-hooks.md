---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
---

## What changed

`ServerPlugin.hooks` (and so `defineDomain`) now declares `onMembershipEnded` and `onTenantSuspended`, the two hooks kit-core already ran inside their operation for every unit.

- `@rocketflare/kit-sdk/plugin-types` re-exports `MembershipEnded` and `TenantSuspendedContext`.
- A domain or plugin can end a per-person grant in the same transaction that removes the membership or sets the block.
- No runtime change: kit-core's dispatch and the `units:hooks` conformance suite (U2, U4) are unchanged.

## How to apply

- If the app added `onMembershipEnded` or `onTenantSuspended` to `packages/kit-sdk/src/plugin-types.ts` by hand, take the kit's version; `pnpm kit:upgrade` merges it, and a conflict is resolved by keeping the kit's lines.
- Nothing else: an app that declares neither hook is unaffected.

## Conflicts to expect

`packages/kit-sdk/src/plugin-types.ts`, in an app that declared either hook there itself.

## Verify

- `pnpm test config packages/kit-sdk/tests/config/in-operation-hooks.test.ts` passes.
- `pnpm gate` passes.
