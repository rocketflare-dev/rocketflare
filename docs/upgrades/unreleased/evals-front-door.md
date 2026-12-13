---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`@rocketflare/kit-evals` exports what an app's own eval target needs (`caseWorld`, `promptHash`, `tenantSpend`, `withEvalScope`, `createChatClient`), and `EVAL_TENANT=<slug>` runs each case in an existing tenant instead of a fresh one.

- The front door adds `caseWorld`, `promptHash`, `tenantSpend` and `withEvalScope` for a target that drives a domain service, and re-exports kit-ai's `createChatClient` / `ChatClientOptions` / `ChatClient` for an eval script that calls a provider directly. kit-evals stays dev-only.
- `caseWorld` honours `EVAL_TENANT=<slug>`: the case joins that tenant as a new owner, so a suite can run over a local copy of real data; an unknown slug fails the case.
- Found in an app's replant, whose own targets and scripts reached these through kit-evals' private modules.

## How to apply

- Nothing to do. An app that edited `packages/kit-evals/src/index.ts` or `fixtures.ts` for the same exports: take the kit's files, and rename its own tenant variable to `EVAL_TENANT` wherever its scripts or docs set it.

## Conflicts to expect

- `packages/kit-evals/src/index.ts` and `packages/kit-evals/src/fixtures.ts`, in an app that made the same edit: keep the kit's.

## Verify

- `pnpm gate` passes.
- `EVAL_TENANT=<slug> pnpm eval <suite> --case <id>` runs the case in that tenant (local database only).
