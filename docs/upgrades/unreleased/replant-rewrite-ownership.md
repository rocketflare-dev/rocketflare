---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's `done phase:rewrite` commits every write of the rewriter again, the files its own open import items name among them, so `next` no longer refuses them as changes that belong to no item.

- `done` on a phase item takes every change; other closes still leave another open item's files.

## How to apply

- Nothing to do in an app: the replant is kit tooling.
- A replant stopped at `next`'s "the worktree has changes that belong to no item" after `done phase:rewrite`: on this kit, take the phase back (`next <wt> --id phase:rewrite --reopen`) and close it again (`done <wt> phase:rewrite --note "…"`): the second commit takes the files left, then run `next`.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
