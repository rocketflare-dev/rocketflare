---
breaking: false
migrations: []
areas: [cli]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`agents inspect` and `agents inventory` print the server's header text through `neutralise()`, each value on its own line, as table cells already were.

- `agents inspect`: the run's id, agent, status, worker, parent, unit, subject and error; a subject id is the requester's own text.
- `agents inventory`: the tool names and tier on the surface lines.
- `runSubjectIdSchema` is unchanged: it is also the response schema, so refusing control characters there would make an already-stored run unreadable.

## How to apply

- Take `packages/kit-cli` (the package carries the change).
- A CLI command of the app's that prints server text outside `renderTable` passes it through `neutralise` from `@rocketflare/kit-cli/output`.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-cli pnpm test cli packages/kit-cli/tests/cli/security/agents-inspect-inert-server-text.test.ts` passes.
- `pnpm gate` passes.
