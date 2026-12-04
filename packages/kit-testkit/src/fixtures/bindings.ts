/**
 * The Worker's bindings as an app test builds them: `createTestEnv(overrides?)` is a
 * `Cloudflare.Env`-shaped env over in-memory fakes (a fresh one per call), `stubs(env)` their
 * inspection surface (`queue.messages`, `files.objects`, `hub.broadcasts`, `ai.runs`,
 * `workflow.created`), `testRuns(env)` the run engine the app builds over it, and the execution
 * context a handler's `waitUntil` lands in. Pass `{ JOBS_QUEUE: undefined }` and friends to
 * exercise a missing binding; `{ MEDIA: new MemoryR2Bucket() }` binds one more bucket.
 *
 * The fakes are the Cloudflare package's (kit-internal there); this is the public door an app's
 * tests import them through, so an upgrade that moves them changes this file, not the app.
 */
export {
  createExecutionContext,
  createTestEnv,
  MemoryR2Bucket,
  type RecordedMessage,
  stubs,
  type TestEnv,
  type TestExecutionContext,
  testRuns,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
