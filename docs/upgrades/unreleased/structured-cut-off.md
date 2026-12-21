---
breaking: false
migrations: []
areas: [ai, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`callStructuredTool` (and every structured read built on it) no longer wastes its retry on an answer cut off at `maxTokens`. When the model stops at the limit, the same question is asked once more at double the limit; when that is cut off too, it throws `StructuredOutputError` with `<tool>: the answer was cut off at maxTokens <n>; raise maxTokens`, and `issues` is `{ reason: 'cut off at maxTokens', maxTokens }`. Before, the partial answer failed the schema, the retry ran at the same limit, and the error was the generic `the model did not return valid input`. `.claude/rules/kit/agents.md` says to leave `maxTokens` at its default unless the answer needs more.

## How to apply

- Take the kit-ai change and the `agents.md` line. In the app, look for a structured call that sets `maxTokens` below 4096, and remove it or raise it. <!-- applies: grep apps/web/src/** maxTokens -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
- `pnpm test --kit kit-ai packages/kit-ai/tests/config/agent-loop.test.ts` passes.
