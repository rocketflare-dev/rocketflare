---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`@rocketflare/kit-sdk/ai` exports `AiError`, `AiErrorCode` and `isRetryableAiError`, so a unit can tell a provider failure from a bad answer when `ctx.ai.structured` throws.

- `AiError` is the class every model call throws for a provider failure, so `err instanceof AiError` works; `code` is `rate_limit`, `unavailable`, `auth`, `invalid_request` or `unknown`.
- `isRetryableAiError(err)` is the kit's own rule, now one function in kit-ai (`models/internal/errors.ts`) that the agent run's step retry also calls: `rate_limit` and `unavailable` are retryable, anything else (and anything that is not an `AiError`) is not.
- CONCEPTS §9 and the kit-sdk and kit-ai models READMEs say so.

## How to apply

- Nothing to do for the kit's part: the changes are in `packages/kit-ai`, `packages/kit-agents` and `packages/kit-sdk`, which the upgrade merges.
- A unit that recognised a provider failure by `err.name === 'AiError'` and a string `code` uses `err instanceof AiError` (and `isRetryableAiError(err)` where it wants the kit's retry rule) from `@rocketflare/kit-sdk/ai` instead.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/unit-ai-structured.test.ts` passes.
