/**
 * `@testkit/integration` — the host's test harness, as a DECLARED entry.
 *
 * Before this existed, both installed plugins reached the harness through six-level relative climbs
 * into the web app's old test helpers: five modules and twenty-one symbols, none of them declared,
 * none of them covered by anybody's semver. That is the same coupling the plugin API removed from a
 * plugin's SOURCE, and it was left out of the rule only because there was nowhere to point it.
 * There is now, so a plugin's tests are in scope for the rule like everything else.
 *
 * **Two entries, split by what a test needs rather than by which project it runs in.** This one is
 * the harness: a real database, the real Hono app, real bindings-shaped stubs, and the UI's provider
 * tree. `@testkit/unit` is the other — builders for the plugin context family, for tests that never
 * touch data. The names below are re-exports, so the kit's own helpers stay the single
 * implementation and a plugin and a kit test are running the same code.
 *
 * **It is registered in `tsconfig.json` and `vitest.config.ts` and DELIBERATELY NOT in
 * `vite.config.ts`.** A `src/` file that imports `@testkit` therefore fails the build rather than
 * shipping the harness — `@testing-library/react`, the seed fixtures, a Postgres client — into
 * somebody's browser bundle. `packages/kit-testkit/checks/config/testkit-alias.test.ts` pins all three halves of that,
 * and scans `src/` directly, because a scan says which file is wrong where a failed build only says
 * that one is.
 */

import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import type { ReactElement } from 'react'
import { needTestKitUi, testAppUi } from './fixtures/test-app'
import type { ProviderOptions } from './fixtures/ui'

// The UI harness is the app's, handed in: load it (and the UI assembly) before the file's tests.
needTestKitUi()

// ---- the database ------------------------------------------------------------------------------

/**
 * The shared pooled handle, and the ONLY source of a `db` the `@testkit/unit` builders accept.
 * `safetyCheck()` inside it refuses anything but a localhost database under `NODE_ENV=test`.
 */
export { cleanDatabase, setupTestDatabase, testDatabaseUrl } from './fixtures/db'

// ---- bindings and the app ----------------------------------------------------------------------

/**
 * `createTestEnv()` is `Cloudflare.Env`-shaped with in-memory stubs; `stubs(env)` is their
 * inspection surface (`queue.messages`, `files.objects`, `hub.broadcasts`, `ai.runs`,
 * `workflow.created`). Pass `{ JOBS_QUEUE: undefined }` and friends to exercise a missing binding.
 */
export {
  createExecutionContext,
  createTestEnv,
  type RecordedMessage,
  stubs,
  type TestEnv,
  waitOnExecutionContext,
} from './fixtures/bindings'
/**
 * `request(path, init?, options?)` drives the REAL app through every middleware and drains
 * `waitUntil` before returning, so a deferred write has landed by the time an assertion runs.
 *
 * **A plugin's tenant-isolation case goes through here and nowhere else.** Driving the real mount as
 * a second tenant is what proves the predicate; a builder from `@testkit/unit` proves the branch.
 */
export { json, type RequestOptions, request } from './fixtures/request'
/**
 * `visitorAs(db, { role, tenantId, host, attrs? })`: a real external person signed in on a public site
 * host, and `visitor.request(path)`, their browser. For a page that shows one thing to a stranger and
 * another to a partner, and for proving that one partner's page never shows another's rows.
 */
export { type TestVisitor, type VisitorOptions, visitorAs } from './fixtures/visitors'

// ---- a deterministic model --------------------------------------------------------------------

/**
 * `scriptPlatformChat(env, turns)` scripts the platform chat model (the `AI` binding's stub), so a
 * plugin route that calls `streamChat` — or anything else that resolves chat — runs the REAL resolve
 * seam, streaming loop and AG-UI encoder against a model that answers what the test says, with no
 * `vi.mock` of a core module. `createTestEnv({ AI: undefined })` is the "no provider" case (503
 * `ai_not_configured`). `aguiFrames(res)` parses the AG-UI body back into typed events;
 * `aguiTypes` / `customEvents` are the sequence and the CUSTOM events of a run.
 */
export {
  aguiFrames,
  aguiTypes,
  customEvents,
  type PlatformChatCall,
  type PlatformChatTurn,
  scriptPlatformChat,
} from './fixtures/ai'

// ---- the cron dispatcher -----------------------------------------------------------------------

export { InterruptDeclinedError } from '@rocketflare/kit-ai/tool-loop/agent-loop'
/**
 * The host's scheduled dispatcher, so a plugin can prove its task and the toml expression MET.
 *
 * A plugin declares the cron EXPRESSION in its `plugin.json` (which is what
 * `pnpm provision cloudflare <env>` copies into both tomls) and the TASK through
 * `ServerPlugin.scheduledTasks`. Those are two halves of a handshake, and the failure mode when
 * they disagree is silent: a task registered under an expression no toml carries simply never
 * runs, and nothing anywhere says so.
 *
 * `SCHEDULED_TASKS` is the merged registry — the kit's tasks plus every installed plugin's — and
 * `runCron(cron, env, ctx)` runs the ones registered for that expression and returns a report per
 * task. So the assertion a plugin wants is one line: dispatch the expression the manifest
 * declares, and find your task's name in the report with `status: 'ok'`.
 *
 * **Scope the tick to your own work.** Unscoped, it runs every installed unit's tasks for every
 * organisation in the database — in the shared test database, every tenant the suite has made, which
 * costs seconds. `runCron(cron, env, ctx, { unit: 'my-plugin', tenants: [tenant.id] })` runs only
 * your unit's tasks under that expression, and only for that organisation (every other one is seen
 * as off); it still goes through the dispatcher, and throws when your unit registers nothing under
 * the expression. `tasks: ['my-plugin.sync']` picks tasks by name; `registry` dispatches a table of
 * a test's own (`CronScope`).
 *
 * Note what the report gives you that a direct call does not: a task that THREW is `'failed'`
 * rather than a rejected promise, because the dispatcher try/catches each task individually so one
 * plugin's failure cannot stop the kit's nightly prune. Asserting `'ok'` is therefore a real
 * assertion, not a formality.
 */
export type { ScheduledTask, TaskReport } from '@rocketflare/kit-core/jobs/internal/scheduled'
/**
 * The agent Workflow itself, as the Worker declares it: `class AgentRunWorkflow extends
 * createAgentRunWorkflow(kit) {}`, driven with `createFakeWorkflowStep().step` (each `do`, `sleep`
 * and `waitForEvent` recorded; a wait answered from `onWait`). Swap an agent's body for a test in
 * the app's agent table (`AGENTS[key] = { ...original, run }`, restored after it) to prove what the
 * unit does when a run ends a given way; a swapped body throws `InterruptDeclinedError` for a
 * person declining an approval (the run settles `cancelled`, no error).
 */
export { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
export {
  createFakeWorkflowStep,
  type FakeWorkflowStepOptions,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
/**
 * One tool asked for in chat, and its approval answered as the kit's card does: `callToolInChat({ env,
 * headers, tool, input })`, then `asked.card` and `answer('resolved')`. Use it for any test of an approval:
 * one that names no card is a 409 whatever the tool would have done.
 */
export {
  type CallToolInChatOptions,
  callToolInChat,
  type ToolCalledInChat,
} from './fixtures/chat-tool'
export { type CronScope, runCron, SCHEDULED_TASKS } from './fixtures/entry-points'
/**
 * Run one agent to its end in-process (claim → execute, the Workflow's own steps) and return the
 * outcome and the settled row: a real run, its tools built from every unit for the requester.
 */
export { type RunAgentOptions, runAgent } from './internal/agent-runs'
/**
 * Run the `event.deliver` jobs an emit queued through the real consumer — each subscriber's
 * own delivery — and report `{ subscriber, eventId, outcome }` for each. Other jobs stay queued.
 * `runQueuedJobs(env, db, type)` runs the queued jobs of any one type the same way (a webhook's
 * `integrations.inbox`, a plugin's own).
 */
export { deliverEvents, type EventDelivery, runQueuedJobs } from './internal/events'
/**
 * A person's direct upload through the real app: `directUpload(env, cookie, target, { bytes, name,
 * type }, fields?)` runs `POST /api/uploads` → the Worker's own PUT URL → confirm, and answers the
 * confirm (or the refusal before it). `createUploadRequest` / `putUpload` / `confirmUploadRequest`
 * are the steps alone, for a test about one of them.
 */
export {
  confirmUploadRequest,
  createUploadRequest,
  directUpload,
  putUpload,
  type TestUploadFile,
} from './internal/uploads'
// ---- the MCP server ----------------------------------------------------------------------------

/**
 * A plugin's tool over the REAL `/mcp`, as a connected client would call it.
 *
 * `callMcpTool(db, tool, { as, tenant, args?, scopes?, exposure? })` turns the organisation's MCP
 * switch on, writes a connection for `as` exactly as the consent screen would, lists the tools and —
 * only when this one is listed — calls it. `listed: false` is the answer for a tool the client is
 * never offered (unexposed, approval-gated with no `mcp.withoutApproval`, chat-only, its flag off); a listed one carries its
 * `listing` (title, annotations) and answers
 * `{ isError, text, json, structured }`. **A plugin proves its tool's scoping here**: call it as a
 * member of a second organisation, or as somebody outside a group, and assert the rows are absent —
 * the same proof the tenant-isolation case gives the mount.
 *
 * `connectMcp` / `enableMcp` / `mcpClient` / `mcpTestEnv` are the pieces, for a case that needs a
 * connection it then breaks (revoke the member, turn MCP off) or a raw JSON-RPC exchange.
 */
export {
  callMcpTool,
  connectMcp,
  enableMcp,
  type McpToolCallResult,
  mcpClient,
  mcpTestEnv,
  type TestMcpConnection,
  toolJson,
} from './fixtures/mcp'

// ---- fixtures ----------------------------------------------------------------------------------

/**
 * Users, tenants, memberships, sessions and API keys, written the way production writes them —
 * credentials stored hashed, the raw value returned for the request. Every factory suffixes a
 * unique id, so files running in parallel never collide and nothing truncates between them.
 */
export {
  bearerHeader,
  createTestApiKey,
  createTestGlobalAdmin,
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  SESSION_COOKIE_NAME,
  sessionCookieHeader,
  type TestSeed,
  uniqueId,
} from './fixtures/auth'

// ---- the role matrix ---------------------------------------------------------------------------

/**
 * A plugin's or domain's test runs under the app's matrix, the one it is installed in. One that acts
 * as "someone who may" asks the matrix for that person's role (`roleThatCan`, `roleThatCannot`,
 * `roleWhere`, `roleCan`, `tenantRoleKeys`) instead of naming `member` or `admin`, so it holds
 * whatever cells the app chose; `withRoleMatrix(m)` runs a file over a fixture matrix (restored
 * after it). `withKitDefaultRoles()` runs a file under the kit's default cells: right only for a
 * test whose answers ARE the kit's cells, with the reason beside it. (A kit package's own tests
 * run under the kit's cells by rule; `withAppRoleMatrix()` is their opt-out.) `appRoleMatrix()` /
 * `kitDefaultRoleMatrix()` read the two.
 */
export {
  appRoleMatrix,
  kitDefaultRoleMatrix,
  roleCan,
  roleThatCan,
  roleThatCannot,
  roleWhere,
  tenantRoleKeys,
  withAppRoleMatrix,
  withKitDefaultRoles,
  withRoleMatrix,
} from './fixtures/roles'

// ---- the UI harness ----------------------------------------------------------------------------

/**
 * A UI assembly with no app (no units, the kit's nav items, the neutral brand), for a block tested
 * on its own: `renderWithProviders(ui, { kitUi: testKitUi({ units: [myUnit] }) })`. Without the
 * option, `renderWithProviders` mounts the app's assembly, the one the plugin is installed in.
 */
export { testKitUi } from './kit-ui'
/**
 * `renderWithProviders` mounts the same provider tree `App.tsx` does — the app's UI assembly →
 * QueryClient → Auth → Ability → Router — so a plugin's page and nav item are exercised through the
 * kit's REAL guards and the app it is installed in.
 *
 * That is the point of re-exporting it rather than letting a plugin build its own: an app on this
 * kit once wrote a nav test against a re-implementation of the guard, and the re-implementation is
 * what hid the bug it was meant to catch (a server gate reading the CASL ability, where a global
 * admin's `manage all` satisfies every `Feature:` subject). Anything that re-derives what the real
 * hook does is worthless.
 *
 * The render and the session fixtures are the app's harness, handed in through `provideTestApp`
 * and loaded before the file's hooks run: call them inside a hook or a test.
 */
export function renderWithProviders(ui: ReactElement, options?: ProviderOptions) {
  return testAppUi().renderWithProviders(ui, options)
}
/** Packed rules exactly as the server emits them for a role of the app's, for `IDS.user`. */
export function rulesFor(
  role: RegisteredRole | null,
  isGlobalAdmin?: boolean,
  features?: string[],
  userId?: string
) {
  return testAppUi().rulesFor(role, isGlobalAdmin, features, userId)
}
/** A signed-in owner of Acme by default, its permissions packed from the app's units. */
export function makeSession(overrides?: Partial<SessionResponse>) {
  return testAppUi().makeSession(overrides)
}
export {
  createTestQueryClient,
  errorResponse,
  IDS,
  jsonResponse,
  makeAgentRun,
  makeTenant,
  makeUploadTicket,
  makeUser,
  markAppStale,
  notFoundResponse,
  paged,
  type RouteTable,
  requestBody,
  resetAppVersion,
  stubFetch,
  stubHealthFetch,
  stubSessionFetch,
  unauthorizedResponse,
} from './fixtures/ui'
