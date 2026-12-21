---
breaking: false
migrations: []
areas: [ai, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-ai/./knowledge/tools#ToolSourceUnit
    change: compatible
  - row: kit-ai/./knowledge/tools/search-knowledge#searchKnowledgeTool
    change: compatible
---

## What changed

A domain or a plugin that indexes records into the knowledge base can say what they are, and chat's prompt names them whenever `search_knowledge` is offered.

- New optional slot `knowledgeDescription: string` on a unit's server half (`defineDomain`, `ServerPlugin`): one sentence saying what the unit's indexed records are and which questions they answer.
- The kit joins the sentences of the units the reader may open into `search_knowledge`'s `promptHint`, so they reach the system prompt of chat and of agent runs on every turn that offers search. A unit turned off for the organisation, or closed to the reader, adds nothing. With no declaration the prompt is unchanged.
- `searchKnowledgeTool` takes an optional `recordDescriptions`.
- `.claude/rules/kit/plugin-server.md`, `.claude/skills/rf-how-do-i/slice.md` ("Chat that uses your records") and `docs/CONCEPTS.md` §9 describe it.

## How to apply

- If your app tells chat about a unit's records in `apps/web/src/app-prompts.ts` (`appendix.chat` or a `defaults.chat` sentence naming them), move the sentence to that unit's `knowledgeDescription` and remove it from the prompt: the declared sentence follows the unit's visibility, the appendix reaches every reader.
- For each domain or plugin that calls `ingestDocument`, consider adding a `knowledgeDescription`.

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ai config packages/kit-ai/tests/config/knowledge-description.test.ts` passes.
