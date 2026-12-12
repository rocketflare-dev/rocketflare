---
breaking: false
migrations: []
areas: [ui, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A `pnpm design:lint` ban now warns in an app: each one prints as a `⚠` line (the rule, file:line, the reason and the fix) and the command exits 0, because the look is the app's. The kit repository still fails on one.

- `packages/kit-tools/bin/design-lint.mjs` reads `.rocketflare.json` once (`isKitRepository`) and switches every rule at that one point; no rule keeps failing in an app. `--json` exits the same way and carries `strict`.
- Reflexes are unchanged (notes, never a failure). The guard still holds a session's `Stop` once for a ban in a file changed in that session.

## How to apply

- Nothing to do; a `design:lint` ban now warns in an app. To fix one, apply the `Fix:` it prints; to keep a style and quieten the line, write `// ui-allow <rule>: <reason>` (`/* … */` in CSS) on the line above.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/ui-lint-lib.test.ts` passes.
- `pnpm design:lint` exits 0 in the app.
