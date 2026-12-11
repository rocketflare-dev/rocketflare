---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant check` (and `plant`, which runs it) refuses an app whose local `main` is behind the remote branch it follows, instead of replanting a stale tree or refusing it as below 0.51.0.

- New check `fresh`: compares `main` with its upstream, else `origin/main`, from the refs as they are (no fetch).
- Behind only: refused, with the one command that brings `main` up to date without touching the checkout (`git fetch origin main:main`, or `git pull --ff-only` when `main` is checked out).
- Diverged: a note; the replant starts from the local `main`.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-check.test.ts` passes in the kit repository.
