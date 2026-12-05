---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The boundary check's public-door rule (every function a domain's `public.ts` or a plugin's server entry exports is `definePublic(...)`) exempts a **pure SQL builder**: a function that is not `async` and whose declared return type is Drizzle's `SQL` (`SQL`, `SQL<T>`, `x.SQL`), read where it is declared, through a re-export too. It runs nothing, so there is nothing for the kill switch to refuse, and `definePublic` (async) cannot wrap a fragment a caller puts inside its own query. An inferred return type is not read: the exemption is always written down. The rule is in `docs/CONCEPTS.md` (the kill switch) and `apps/web/src/plugins/KIT.md`.

## How to apply

- Take the kit's `packages/kit-tools`, `docs/CONCEPTS.md` and `apps/web/src/plugins/KIT.md`.
- A unit that exported its SQL builders as an object to get past the rule may export them as plain functions again, each with `: SQL` written on it.

## Conflicts to expect

- None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/units-lib.test.ts` passes.
- `pnpm test config apps/web/tests/config/units.test.ts` passes.
