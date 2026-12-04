/**
 * The Worker's bindings as an app test builds them: `createTestEnv(overrides?)` is a
 * `Cloudflare.Env`-shaped env over in-memory fakes (a fresh one per call), `stubs(env)` their
 * inspection surface (`queue.messages`, `files.objects`, `hub.broadcasts`, `ai.runs`,
 * `workflow.created`), `testRuns(env)` the run engine the app builds over it, and the execution
 * context a handler's `waitUntil` lands in. Pass `{ JOBS_QUEUE: undefined }` and friends to
 * exercise a missing binding; `{ MEDIA: new MemoryR2Bucket() }` binds one more bucket. One fake per
 * binding for a test that builds an env of its own: `RecordingAi` (`AI`), `RecordingSendEmail`
 * (`EMAIL`), `HostedHubNamespace` and its `FakeWebSocket`s (`NOTIFICATIONS_HUB`), and the
 * `ForwardableEmailMessage` an inbound email arrives as (`MemoryForwardableEmail`).
 *
 * The fakes are the Cloudflare package's (kit-internal there); this is the public door an app's
 * tests import them through, so an upgrade that moves them changes this file, not the app.
 */
export {
  createExecutionContext,
  createTestEnv,
  FakeWebSocket,
  HostedHubNamespace,
  MemoryForwardableEmail,
  MemoryR2Bucket,
  type RecordedMessage,
  RecordingAi,
  RecordingSendEmail,
  stubs,
  type TestEnv,
  testRuns,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
/**
 * The `WorkflowStep` the `AGENT_RUN_WORKFLOW` fake hands a served run body: what a test adapts with
 * `cloudflareStep`, as the Workflow class adapts the step Workflows hands `run()`. And a fake step
 * of a test's own (`createFakeWorkflowStep`), for driving the app's Workflow class directly: it
 * records each `do`, `sleep` and `waitForEvent`, and answers a wait from `onWait`.
 */
export {
  createFakeWorkflowStep,
  type FakeWorkflowStepOptions,
  workflowStepOf,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
