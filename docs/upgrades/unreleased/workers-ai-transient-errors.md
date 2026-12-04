---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A Workers AI "capacity temporarily exceeded" (3040) or internal server error (3043) is now a retryable failure, so an agent run's step retries it instead of failing the run.

- The Workers AI binding throws a plain `Error` with no HTTP status; its message starts with the platform's internal code. `normalizeAiError` read such an error as `unknown`, which `isRetryableRunError` treats as terminal, so one capacity blip failed a run that a retry would have finished.
- Now, for the `workers_ai` provider only, the codes `3040` and `3043` are read from the message and given the status the platform answers for them (429 and 500): `rate_limit` and `unavailable`, both retryable. 3040 is in Cloudflare's documented error table; 3043 is the binding's internal error, seen in use but not listed there.
- Everything else stays as it was: another code (a missing model, the spent daily free allocation), an unnumbered message, and the same words from any other provider are still `unknown` and terminal.
- A retry is safe to take: the tool loop's journal serves the turns and tool results already settled, and the run's budget counts every attempt's usage.

## How to apply

- Take `packages/kit-ai/src/models/internal/errors.ts` and the new `Workers AI binding errors` block in `packages/kit-ai/tests/config/ai-client.test.ts`.
- A copy that worked around this by matching phrases such as `capacity temporarily exceeded` or `internal server error` in `normalizeAiError` should remove those phrases: a status-less "internal server error" from another provider was terminal for a reason and is again.

## Conflicts to expect

`packages/kit-ai/src/models/internal/errors.ts` → `statusOf` gains a `provider` argument and the code table above it → keep the copy's other changes, take the kit's `statusOf`.

## Verify

- `pnpm test config packages/kit-ai/tests/config/ai-client.test.ts` passes.
