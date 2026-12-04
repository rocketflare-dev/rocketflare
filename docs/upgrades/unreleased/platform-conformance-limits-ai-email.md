---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Rate limits and locks, public-site switches, the hosted models, the converter and inbound email each have a conformance suite in the test kit, and the fakes now behave as the runtime does where the suites found otherwise.

- `@testkit/conformance/platform/{limits,switches,ai,converter,email}` (`describeLimits`, `describeSwitches`, `describeAi`, `describeConverter`, `describeEmail`) state each capability's rules at their head, each marked promised, promised but not checkable locally, not promised, or a Cloudflare detail, and assert the promised ones. One `tests/config/platform-<x>-conformance.test.ts` per capability runs its suite on the Cloudflare implementation over the binding fakes and on the in-memory fake.
- The rules the suites assert left `platform-rate-limits.test.ts`, `platform-public-site-switches.test.ts`, `platform-ai.test.ts` and `packages/kit-core/tests/api/rate-limit.test.ts`; what stays is Cloudflare's alone and says so. `packages/kit-platform-cloudflare/tests/config/platform-email.test.ts` is new: the `email` entry hands a handler the runtime's own message.
- `MemoryLocks` expires a lock with its TTL, held at least 60 s as KV holds it; it never expired before. It takes an optional clock (`new MemoryLocks(() => now)`), as `MemoryRateLimiter` does.
- `MemoryLocks` and `MemoryRateLimiter` are no longer atomic: each reads, yields, then writes, as the KV store does, so two calls racing for a free lock or the last slot both win. Atomicity was never promised.
- The `AI` binding fake (`RecordingAi`, and `scriptPlatformChat`) and `RecordingModelRuntime` answer a chat asked with `stream: true` as Workers AI does, an SSE byte stream ending `data: [DONE]`, instead of the whole object; both answer a rerank with `top_k` with at most that many results. `RecordingModelRuntime` gains `script(turns)`, the same turns `scriptPlatformChat` takes.
- New fakes: `MemoryPublicSiteSwitches` (`packages/kit-core/src/testing/internal/public-site-switches.ts`), `MemoryInboundEmail` (`packages/kit-core/src/testing/internal/email.ts`) and the binding fake `MemoryForwardableEmail` (`packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`).
- `DocumentConverter`'s doc comment in `packages/kit-core/src/platform/types.ts` now says what the upload route relies on: a converter takes every `convert`-kind upload type. No code changed.

## How to apply

- Take the kit's five new suites under `apps/web/tests/kit/conformance/platform/`, the five new `apps/web/tests/config/platform-*-conformance.test.ts` files, `packages/kit-platform-cloudflare/tests/config/platform-email.test.ts`, and `apps/web/tests/mocks/{bindings,limits,models,email,public-site-switches}.ts`.
- Take the kit's `apps/web/tests/config/{platform-rate-limits,platform-public-site-switches,platform-ai,platform-conformance-imports}.test.ts` and `packages/kit-core/tests/api/rate-limit.test.ts`, keeping any test the copy added of its own.
- A test of the copy's own that held a lock with `MemoryLocks` and expected it held for ever now sees it expire after its TTL (at least 60 s) on the clock it was given; one that relied on exactly one of two concurrent `acquire` or `check` calls winning relied on what no runtime promises: take a database claim row for that.
- A test of the copy's own that overrode the binding fake's `respond` to return a non-streamed chat answer still works; one that read the default chat answer to a `stream: true` call as an object now gets a `ReadableStream`.

## Conflicts to expect

- `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts` → `RecordingAi.respond` and `scriptPlatformChat` answer through `workersAiChatAnswer` (`packages/kit-core/src/testing/internal/models.ts`) → take the kit's and re-add any member the copy added.
- `packages/kit-platform-cloudflare/tests/config/platform-rate-limits.test.ts` → the KV `describe` blocks are renamed `Cloudflare: …` and rewritten → take the kit's file.

## Verify

- `pnpm test config apps/web/tests/config/platform-limits-conformance.test.ts apps/web/tests/config/platform-switches-conformance.test.ts apps/web/tests/config/platform-ai-conformance.test.ts apps/web/tests/config/platform-converter-conformance.test.ts apps/web/tests/config/platform-email-conformance.test.ts` passes.
- `pnpm gate` passes.
