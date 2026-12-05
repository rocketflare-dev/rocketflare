---
breaking: false
migrations: []
areas: [config, cli, docs]
touches_surfaces: [feature-chat, feature-agents, feature-knowledge, example-cli-commands, demo-seed]
requires_surfaces: []
manual: true
---

## What changed

The optional-feature surfaces list only their scaffold (pages, routes, nav and Home entries, registration lines), never a kit service, so removing one leaves the kit's code in place.

- `feature-chat`, `feature-agents` and `feature-knowledge` are anchored on their page (`ChatPage.tsx`, `agents/AgentsPage.tsx`, `documents/DocumentsPage.tsx`) and list their routes, pages, page tests, `api/index.ts` mounts, `App.tsx` routes, `nav.ts#NAV` items and `HOME_SECTIONS` entries; `feature-agents` also the agents unit's line in `src/kit.ts`.
- They no longer list services (`services/ai/**`, `services/agents/**`, ingest, conversations), `worker.ts`, the plugin API or `packages/shared/src/ai/agents.ts`: those are the kit's, kept whether a feature is used or not.
- `example-cli-commands` is the three registrations in `apps/cli/src/cli.ts`, anchored on the new `apps/cli/tests/example-commands.test.ts`; `pnpm examples remove example-cli-commands` keeps `src/commands/{members,keys,activity}.ts` and their tests.
- `packages/kit-tools/bin/check-ui-bundle.mjs` asks for the run page's own chunk only when `ui/pages/agents/RunPage.tsx` exists, so a build without `feature-agents` passes.
- `demo-seed` lists only `packages/kit-tools/src/seed/seed.ts`; the deterministic embedder is the kit's.

## How to apply

- Take the kit's `packages/kit-tools/bin/check-ui-bundle.mjs` and `.d.mts`.
- A copy that kept `example-cli-commands`: take the kit's `apps/cli/tests/example-commands.test.ts` and the comment above `const members` in `cli.ts` first, so the new anchor exists.
- Replace these five entries in the copy's `.rocketflare.json` `surfaces` with the kit's (a replanted app takes them with 1.0's manifest; from 1.0, `kit:upgrade` replaces each kit surface entry with the target's). An anchor the copy deleted stays deleted: each feature's new anchor, its page, was in the old surface's paths, so a removed feature still reads as removed.
- A copy that removed `example-cli-commands` and wants the commands back: take the kit's `apps/cli/src/commands/{members,keys,activity}.ts`; leave `cli.ts` as it is.

## Conflicts to expect

- `.rocketflare.json` → the copy edited a surface's paths → take the kit's entries, then re-add its own paths.

## Verify

- `pnpm examples` lists the same surfaces as before, each present or absent as before.
- `pnpm gate` passes.
