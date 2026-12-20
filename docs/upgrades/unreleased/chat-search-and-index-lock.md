---
breaking: false
migrations: []
areas: [ai, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

- The chat's default prompt searches the knowledge base whenever the organisation's own documents could change the answer, not only when the message names them. It still does not search for greetings, small talk or questions about the conversation. An app that sets its own chat prompt, or an organisation that overrides it, keeps its text.
- Two runs indexing the same document at once take turns. Before, the second could fail and mark a document `failed` that was indexed and searchable.
- `pnpm test --failed` re-runs a step the last run never reached over this checkout's files when the record came from another worktree.

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
