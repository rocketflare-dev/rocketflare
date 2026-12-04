---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every search that builds a `LIKE`/`ILIKE` pattern from input now escapes `%`, `_` and `\`, so a typed `%` or `_` matches itself instead of any text.

- New `packages/kit-core/src/db/internal/like.ts`: `escapeLike`, `containsPattern` (`%q%`) and `prefixPattern` (`q%`).
- The admin searches (organisations by name or slug, people by email or name, access requests by email) used `` `%${q}%` ``: a search for `%` listed every row, and a search for `a_b` also matched `aXb`. It was never an injection, because the pattern is a bound parameter; the effect was wrong results and a pattern of wildcards scanning the whole table.
- The knowledge entity search already escaped its pattern; it now uses the shared helper. `uniqueSlug`'s prefix lookup uses `prefixPattern` too.
- `.claude/rules/kit/database.md` names the helper.

## How to apply

- Take `packages/kit-core/src/db/internal/like.ts`, `packages/kit-core/src/admin/internal/admin.ts`, `packages/kit-ai/src/knowledge/facts/internal/facts-read.ts`, `packages/kit-core/src/org/internal/tenant-creation.ts` and the new `packages/kit-sdk/tests/api/security/like-search-literal.test.ts`.
- In the copy's own code, replace every `` `%${q}%` `` or `` `${q}%` `` handed to `like`/`ilike` (or written into raw SQL) with `containsPattern(q)` / `prefixPattern(q)`. A copy that already escaped its own patterns can drop its local escape function and import the helper.

## Conflicts to expect

`packages/kit-core/src/admin/internal/admin.ts` → each search line changes from a template literal to `containsPattern(query.q)` → keep the copy's other filters, take the helper call.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/security/like-search-literal.test.ts` passes.
- In `/admin`, searching organisations for `%` lists only organisations whose name or slug contains a percent sign.
