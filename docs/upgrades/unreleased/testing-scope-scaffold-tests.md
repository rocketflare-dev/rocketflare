---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: [feature-chat, feature-agents, feature-knowledge]
requires_surfaces: []
manual: false
---

## What changed

An app receives no tests of the kit's scaffold. The kit's tests of its own pages, routes and assembly run in the kit repository only. No choice an app makes can fail them except changing the page they pin, so in an app they only held the kit's choices in place. A fresh copy's `apps/*/tests/` now holds the examples' tests, the harness (`tests/test-app.ts`, the setups, `tests/ui/helpers/renderWithProviders.tsx`) and the app's own tests.

- Every page test under `apps/web/tests/ui/` leaves the app, the feature surfaces' tests included (chat, agents, knowledge). Its helpers `mcp.ts`, `home-summary.ts` and `assembly-fixtures.tsx` go with them. The examples' four ui tests stay.
- `apps/web/tests/config/{agent-directory,agent-replay-script,app-prompts,bindings-registry,guidance-split,plugin-ui-kit-graph,ui-shell-identity,units-import-order}.test.ts` leave the app.
- Some tests are a package's own and move to it: `run-timeline` to kit-ui (`packages/kit-ui/tests/config/run-timeline.test.ts`), `seed-accounts` and `agent-docs-rule-globs` to kit-tools, and `plugin-list-agents` to kit-sdk (`list-agents.test.ts`).
- The theme checks join the always tier: `tests/ui/contrast.test.ts` and `tests/ui/kit-tokens.test.ts` become `packages/kit-testkit/checks/config/{contrast,kit-tokens}.test.ts`, in the `config` project. A token or alias that resolves to nothing fails. So does a token the kit reads that nothing declares, and an `index.css` that imports its sheets out of order. A pair below its floor prints a `⚠ [kit-check] contrast` line in an app. A kit token that `theme.css` leaves to its fallback prints a `⚠ [kit-check] kit-tokens` line; it used to fail. kit-ui keeps `KIT_TOKENS` and its stylesheet in step in its own tests.
- `apps/evals/tests/datasets.test.ts` no longer requires the `knowledge-chat` starter dataset: it checks that the app's datasets parse. An app that removed knowledge, or replaced the datasets, may delete `knowledge-chat.jsonl`.

## How to apply

- `kit:upgrade` deletes each of these files where the app left it as shipped.
- A copy the app edited is kept and reported with the kit's diff. From then on it is the app's own test: keep it if it tests a page the app changed and fix it as the page changes, or delete it.
- To test a kit page you changed, write your own test under `apps/web/tests/ui/`. The kit's test of that page in the release you came from is a starting point to copy; `/rf-how-do-i` finds it.
- Exemptions or cases you added to a kept `contrast.test.ts` or `kit-tokens.test.ts` go in a test of your own. The kit checks now run without them.

## Conflicts to expect

None in package files. An edited scaffold test is kept and reported, never merged.

## Verify

- `pnpm gate --list` counts `config 26` in `kit checks: always (…)`.
- `pnpm test ui config` passes. Any `⚠ [kit-check] contrast` or `kit-tokens` lines name your own palette.
- `pnpm gate` passes.
