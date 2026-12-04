---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Release notes may carry an `exports` front-matter list naming the kit exports a release added, changed, deprecated or removed, and every kit `@deprecated` tag now opens with its replacement or says it has none.

- Each `@deprecated` tag in the kit's server, UI, CLI and test-kit sources opens with `Use X.` or `No replacement:`; the testkit's `dispatchScheduled` alias has an export statement of its own. Comments only: no code, type or bundle changed.
- `docs/upgrades/README.md` documents the `exports` field of a release note.

## How to apply

- Take the comment changes in `apps/web/src/plugins/types.ts`, `packages/kit-sdk/src/ai.ts`, `packages/kit-sdk/src/uploads.ts`, `packages/kit-ui/src/api/api-client.ts`, `packages/kit-core/src/http/middleware/body-limit.ts` and `packages/kit-cli/src/api.ts` as they come; they reword doc comments only.
- Take the split export in `packages/kit-testkit/src/integration.ts` (`runCron` and `SCHEDULED_TASKS` in one statement, `runCron as dispatchScheduled` in its own) as it comes; both names stay exported.

## Conflicts to expect

None: the hunks touch doc comments and one export statement.

## Verify

- `pnpm typecheck` passes.
- `pnpm gate` passes.
