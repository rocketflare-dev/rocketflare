---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Jobs and storage each have one conformance suite in the test kit, run over the Cloudflare implementation and the in-memory fakes, and the fakes now behave as the runtime does where the suites found they did not.

- `@testkit/conformance/platform/jobs` (`describeJobs`) and `@testkit/conformance/platform/storage` (`describeStorage`) state each capability's rules at their head, each marked promised or a Cloudflare detail, and assert the promised ones. `tests/config/platform-jobs-conformance.test.ts` and `tests/config/platform-storage-conformance.test.ts` run each twice. `tests/config/platform-conformance-imports.test.ts` keeps the suites importing only the neutral seam.
- The rules the suites assert left `packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts`, `platform-storage.test.ts` and `storage.test.ts`; what stays there is Cloudflare's alone and says so.
- `RecordingQueue` (`stubs(env).queue`) records a batch message's delay (its own `delaySeconds`, else the call's) in `options`; before, every batch message's `options` was `undefined`. It copies each body at the send (`structuredClone`), as Queues serialises it, and a new `deliver()` hands what was sent to a consumer as a `MessageBatch`.
- `RecordingJobsQueue` copies each body at the send and gains `deliver()`, which answers a `JobBatch` and how each message was settled.
- `MemoryR2Bucket` (`stubs(env).files`) lists keys in byte order (paging used to lose mixed-case keys), copies the bytes and metadata it is given and every object it answers, and derives the etag from the bytes.
- `MemoryStorage` answers copies of its metadata, derives the etag from the bytes, and its presigned URL names the type, length and expiry it binds.

## How to apply

- Take the kit's `apps/web/tests/kit/conformance/platform/`, the three new `apps/web/tests/config/platform-*conformance*.test.ts` files, and `apps/web/tests/mocks/{bindings,jobs-queue,storage}.ts`.
- Take the kit's `packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts`, `platform-storage.test.ts` and `storage.test.ts`, keeping any test the copy added of its own.
- A test of the copy's own that mutated an object after sending or storing it, and expected the recorded copy to change with it, now sees the value as it was at the call: assert on the value it sent.
- A test of the copy's own that asserted a batch message's `options` was `undefined` now sees `{ delaySeconds }` when a delay was asked.

## Conflicts to expect

- `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts` → `RecordingQueue` and `MemoryR2Bucket` are rewritten in place → take the kit's classes and re-add any member the copy added.
- `packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts` → its `describe` blocks are renamed and four tests removed → take the kit's file.

## Verify

- `pnpm test config apps/web/tests/config/platform-jobs-conformance.test.ts apps/web/tests/config/platform-storage-conformance.test.ts apps/web/tests/config/platform-conformance-imports.test.ts` passes: 55 + 3 tests.
- `pnpm gate` passes.
