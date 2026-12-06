---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: [feature-chat, feature-knowledge]
requires_surfaces: []
manual: false
---

## What changed

The `feature-chat` and `feature-knowledge` removal recipes say that `apps/web/src/env.ts` keeps typing every kit-ai table, so a `db.query.<table>` of a removed table in the app's own code still compiles and fails only when run.

- Each recipe gains a step naming the tables to search for. `env.ts` and `docs/CONCEPTS.md` (kit-ai, Known gaps) record why the type keeps them: kit-ai's and kit-agents' own code reads them, and taking them out of the type fails the kit's compile.

## How to apply

- Nothing to run. If you removed chat or knowledge, search your own code for `db.query.` on their tables (`conversations`, `messages`; `documents`, `chunks`, `knowledgeFacts` and the rest).

## Conflicts to expect

None.

## Verify

- `pnpm examples remove feature-chat` (plan only) prints the new step.
