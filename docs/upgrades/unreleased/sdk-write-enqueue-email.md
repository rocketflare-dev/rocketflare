---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`@rocketflare/kit-sdk/email` adds `writeEmail` and `enqueueEmail`, so a unit can write an email's outbox row inside the transaction of its cause and queue the send once that has committed.

- `writeEmail({ ...ctx, db: tx }, email)` writes the `email_outbox` row, queues nothing, and answers an `EmailRef` (`{ emailId, tenantId }`). It throws before writing when the deployment has no `JOBS_QUEUE`, so the cause rolls back.
- `enqueueEmail(ctx, ref)` queues the `email.send` job for that row: call it after the commit, never inside the transaction.
- `queueEmail` is unchanged: it writes and queues at once, for a caller with no transaction (call it after your own commit).

## How to apply

- Find each `queueEmail` called after a transaction whose email should commit with it. Write the row inside the transaction with `writeEmail({ ...ctx, db: tx }, …)` and call `enqueueEmail(ctx, ref)` after the commit. <!-- applies: grep **/*.ts queueEmail\( -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
