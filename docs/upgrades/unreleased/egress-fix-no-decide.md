---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The fix `pnpm plugin check` (and the gate) prints for a tool with no `egress` answer no longer points at `pnpm kit:upgrade --decide tool-egress`: that helper belonged to the 0.x upgrader and does not exist in 1.x. It now says to read the handler through every call it makes, into another unit too (a `public.ts` function, a plugin's service), since a write that reaches an outside system through another unit is `egress: true`, and to say so when a call cannot be followed rather than answer `false`.

## How to apply

- Take the kit's `packages/kit-tools` (it arrives with the kit upgrade).

## Conflicts to expect

- None.

## Verify

- `pnpm plugin check` on a tool with no `egress` names no `--decide` command.
