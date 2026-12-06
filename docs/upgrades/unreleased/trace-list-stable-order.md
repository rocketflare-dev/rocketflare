---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The trace list (`GET /api/traces`, `rocketflare traces`) has a stable order when two traces start in the same millisecond.

- It was ordered by start time alone. On a tie, Postgres picked the order, so a page could repeat or skip a trace. A tie is now broken by trace id, newest start first as before.

## How to apply

Nothing: the query is in `kit-agents`.

## Conflicts to expect

None: the query is kit package code.

## Verify

- `pnpm test api` passes, including `/api/traces` "lists only the caller tenant traces, newest first".
