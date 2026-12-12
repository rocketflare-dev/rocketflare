---
breaking: false
migrations: []
areas: [api, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

**New app file:** `apps/web/src/api/response-headers.ts` holds `APP_RESPONSE_HEADERS`, the headers the app adds to every Worker response. They used to be a `const` inside `apps/web/src/api/index.ts`. The file is app-owned (kit-tools `APP_OWNED_PATHS`, and the shell in `scripts/lib/kit-packages.mjs`), so an upgrade adds it once, never overwrites it, and reports a kit change to it with its diff, as it does for `src/app-prompts.ts`.

- `apps/web/src/api/index.ts` imports `APP_RESPONSE_HEADERS` from `./response-headers`; the doc comment moved with it.
- kit-core `tests/api/no-index.test.ts` reads the app's set. With `NO_INDEX` unset, the kit adds nothing, and what is left is the app's own `X-Robots-Tag` if it sets one.
- kit-core `tests/api/job-actor-pins.test.ts` ticks every cron the app's kit units schedule (an app may move the agent sweep: `sweepCron`), rather than a fixed list.
- Docs: `docs/CONCEPTS.md` §3, `docs/ADAPTING.md`, the middleware README, the `rf-how-do-i` and `rf-replant` skills.

## How to apply

- The upgrade adds `apps/web/src/api/response-headers.ts` (empty) when the app has none. Move the entries of the `const APP_RESPONSE_HEADERS` in `apps/web/src/api/index.ts` into it. Then delete the `const` and its comment from `index.ts`, and add `import { APP_RESPONSE_HEADERS } from './response-headers'` beside the other local imports.
- An app that already has the file keeps it: the upgrade reports the kit's copy and leaves the app's.

## Conflicts to expect

`apps/web/src/api/index.ts` is the app's (shell): its diff is reported, not applied. Make the edit above by hand.

## Verify

- `pnpm test api packages/kit-core/tests/api/no-index.test.ts packages/kit-core/tests/api/job-actor-pins.test.ts` passes.
- `pnpm gate` passes.
