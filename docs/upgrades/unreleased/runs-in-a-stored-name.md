---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A porting step 1.15.1 left out: an agent run that a job starts in a stored person's name is cancelled every time once that person has been removed or blocked.

- Nothing changes in this release. Since 1.15.1 such a run settles `cancelled` with the reason `requester_lost_access`, so automatic work in that name stops with no error

## How to apply

- Find each `startAgentRun` whose `triggeredBy` is a stored user id (a mailbox's owner, a record's creator) and decide by who asked for the run. **A run the person asked for themselves**: keep their id, so that it stays cancelled once they have gone. **Automatic work**: pass their id while they have access, else `null`. `await memberCan(ctx, { tenantId, userId }, 'read', 'Tenant')` from `@rocketflare/kit-sdk/public` answers that: `false` once they are removed or blocked, and 403 `role_confined` for a role confined to its own paths, whose runs fail, so treat that as no access too. **Before you pass `null`, check that it does not widen the run**: with nobody behind it the run loses the person's groups, permissions and own accounts, but it is offered the tools and open documents of every unit that is turned on, also one restricted to groups, and it uses the organisation's integration accounts even where they are not shared with people. Where that is more than the person had, do not start the run, and tell an admin. Its asks go to the admins. Work whose run was already cancelled needs a new `idempotencyKey`: the old one returns the cancelled run. <!-- applies: grep apps/web/src/**/*.ts (?<!\.)\btriggeredBy(?:\s*[,}]|\s*$|\s*:(?!\s*(?:null|undefined)\b)) -->

## Conflicts to expect

None.

## Verify

- For each automatic run: remove its stored person in a test organisation, let the job start the run again, and see it succeed, or not start at all
