---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./admin/admin-console#leaveSupportAs
    change: compatible
  - row: kit-core/./admin/admin-console#setGlobalAdminAs
    change: compatible
  - row: kit-core/./org/members#endSupportMemberships
    change: compatible
---

## What changed

Calling `leaveSupportAs`, `setGlobalAdminAs` or `endSupportMemberships` without `units` is deprecated: a later minor makes `units` required, so every `support` row ending runs the units' `onMembershipEnded`.

- Their inputs are named types, `LeaveSupportDeps`, `SetGlobalAdminDeps` (`@rocketflare/kit-core/admin/admin-console`) and `EndSupportMembershipsInput` (`@rocketflare/kit-core/org/members`), each with `units` marked deprecated while it is optional. The deprecation is of leaving it out, not of the field.

## How to apply

- Pass `units: unitsOf(c)` to every call of `leaveSupportAs` or `setGlobalAdminAs` that leaves it out, and the app's units to every call of `endSupportMemberships`. <!-- applies: grep apps/** (leaveSupportAs|setGlobalAdminAs|endSupportMemberships)\( -->
- An editor may show `units` struck through where it is passed: that is the deprecated optional form, and passing it is right. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
