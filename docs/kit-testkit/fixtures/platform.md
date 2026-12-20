# `@rocketflare/kit-testkit/fixtures/platform`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/platform.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The platform as the app builds it, over a test env's binding fakes.

**Functions:** [`testPlatform`](#testplatform) · [`testStorage`](#teststorage)

**Classes:** [`RecordingJobsQueue`](#recordingjobsqueue)

**Interfaces:** [`RecordedJob`](#recordedjob)

## RecordedJob

interface. Declared in `packages/kit-core/src/testing/internal/jobs-queue.ts`.

```ts
interface RecordedJob
```

- `body: JobEnvelope`
- `delaySeconds?: number`

## RecordingJobsQueue

class.

A recording producer that validates against the app's job contracts (read at the first send), or the contracts given.

```ts
class RecordingJobsQueue extends NeutralRecordingJobsQueue
```

- `constructor(contracts?: JobContracts)`

## testPlatform

function.

The app's `kit.platform` over this env (`null` members without their bindings).

```ts
function testPlatform(env: TestEnv): Platform
```

## testStorage

function.

The file store the app builds over this env's `FILES` (`null` without it), with the app's config (`kit.config`).

```ts
function testStorage(env: TestEnv): StorageService | null
```
