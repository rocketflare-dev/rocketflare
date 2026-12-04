/**
 * The database seam between the app and the kit's packages (`db/client.ts`).
 *
 * - The client takes its schema from the caller: it imports no table, so what `db.query` reaches is
 *   exactly the schema handed in (the app hands its barrel in through `kit.database`).
 * - `Database` is the app's whole schema through `DatabaseRegistry`, which `src/env.ts` fills.
 * - `KitDatabase<S>` is a package's view: the app's `Database`, a transaction's `tx`, and a higher
 *   package's view are all assignable to a lower one's with no cast. A `with:` over a relation only
 *   the shell composes is typed `never` on a package's view.
 *
 * - kit-core's functions take its view (`KitDatabase`): the app's `Database`, a higher view and a
 *   transaction all pass in with no cast, and a transaction opened on the view passes on to the next
 *   kit-core function as it is. A view handed OUTWARD, to code typed against the app's whole schema,
 *   is widened by `asAppDatabase` (an identity function) and by nothing else; passing a view to a
 *   function still typed `Database` does not compile, so a later slice cannot quietly re-widen core.
 * - kit-ai's functions take the view of their context (spend, inference, knowledge, conversation:
 *   `AiSpendDatabase` … `AiDatabase`, each the one below it plus the context's tables), because a
 *   lower context may not import a higher one's. The app's database, kit-agents' view and a
 *   transaction on any of them pass in; kit-core's view, or a lower context's, does not; and a kit-ai
 *   view into a function still typed `Database` does not compile either.
 * - kit-agents' and kit-mcp's functions take their package's view (`AgentsDatabase`, then
 *   `McpDatabase` above it): the app's database, kit-mcp's view (into kit-agents) and a transaction
 *   on any of them pass in; kit-ai's view (into kit-agents) or kit-agents' (into kit-mcp) does not;
 *   and neither view goes into a function still typed `Database` without `asAppDatabase`.
 * - The test kit, the Cloudflare platform and the SDK take the narrowest view or slice they read,
 *   which only widens what they accept: a published `@testkit/*` fixture takes the app's database,
 *   any view at or above its own and a transaction, and answers the same row types as before; the
 *   pooled handle `setupTestDatabase` hands out is still the app's `Database`. The platform builder
 *   takes kit-core's config slice, and the SDK's secrets the one key they read. (The test kit's
 *   modules are imported for their types only: loading them would load the app.)
 *
 * The type half is checked by `pnpm typecheck` (`expectTypeOf`, `@ts-expect-error`); the functions
 * holding it are never called.
 */

import type { AgentsDatabase } from '@rocketflare/kit-agents/internal/database'
import { getRun, lastEventSeq } from '@rocketflare/kit-agents/runs/internal/runs'
import type { AiDatabase } from '@rocketflare/kit-ai/internal/database'
import type { AiKnowledgeDatabase } from '@rocketflare/kit-ai/knowledge/internal/database'
import type { AiInferenceDatabase } from '@rocketflare/kit-ai/models/internal/database'
import { getPromptOverride } from '@rocketflare/kit-ai/prompts/internal/registry'
import { documents } from '@rocketflare/kit-ai/schema'
import type { AiSpendDatabase } from '@rocketflare/kit-ai/spend/internal/database'
import { recordUsage } from '@rocketflare/kit-ai/spend/usage'
import { recordActivity } from '@rocketflare/kit-core/activity/activity'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import {
  asAppDatabase,
  type CoreSchema,
  createDatabase,
  type Database,
  type KitDatabase,
  type RegisteredSchema,
} from '@rocketflare/kit-core/db/client'
import { withTenantScope } from '@rocketflare/kit-core/db/internal/tenant-scope'
import { isUnitOff } from '@rocketflare/kit-core/org/internal/domain-switch'
import { getSingleTenant } from '@rocketflare/kit-core/org/internal/tenant-creation'
import { users } from '@rocketflare/kit-core/schema'
import type { McpDatabase } from '@rocketflare/kit-mcp/internal/database'
import { getMcpSettings } from '@rocketflare/kit-mcp/internal/settings'
import type * as cloudflareDb from '@rocketflare/kit-platform-cloudflare/database'
import type * as cloudflare from '@rocketflare/kit-platform-cloudflare/platform'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import type * as secrets from '@rocketflare/kit-sdk/secrets'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type * as appSchema from '@/db/schema'
import { reviewersOfFacts } from '../../../../packages/kit-ai/src/knowledge/facts/notify'
import type * as agentRuns from '@rocketflare/kit-testkit/internal/agent-runs'
import type * as auth from '@rocketflare/kit-testkit/fixtures/auth'
import type * as testDb from '@rocketflare/kit-testkit/fixtures/db'
import type * as facts from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import type * as mcpHelpers from '@rocketflare/kit-testkit/fixtures/mcp'

describe('the database seam', () => {
  it('queries exactly the schema it was handed', async () => {
    // postgres.js connects lazily: nothing here reaches a server.
    const handle = createDatabase('postgres://nobody@127.0.0.1:9/none', { users })
    const query = handle.db.query as Record<string, unknown>
    expect(Object.keys(query)).toEqual(['users'])
    expect(query.documents).toBeUndefined()
    await handle.close()
  })

  it('widens with an identity function', () => {
    const view = { stands: 'for a handle' } as unknown as KitDatabase
    expect(asAppDatabase(view)).toBe(view)
  })

  it('registers the app schema with every kit-ai table, and keeps documents reachable from kit-ai', () => {
    // kit-ai's code is typed against all its tables whichever of its units the app registers
    // (`src/env.ts`), so the barrel is widened by the whole kit-ai schema.
    expectTypeOf<RegisteredSchema>().toEqualTypeOf<
      typeof appSchema & typeof import('@rocketflare/kit-ai/schema')
    >()
    expect(documents).toBeDefined()
  })
})

// ---- Types only: never called -----------------------------------------------------------------

function core(db: KitDatabase<CoreSchema>) {
  return db.query.users.findFirst({ columns: { id: true } })
}
function ai(db: AiDatabase) {
  // kit-ai's own `one()` into kit-core's `files` is part of its view.
  return db.query.documents.findFirst({ columns: { id: true }, with: { file: true } })
}
function agents(db: AgentsDatabase) {
  return db.query.agentRuns.findFirst({ columns: { id: true }, with: { tenant: true } })
}
function mcp(db: McpDatabase) {
  return db.query.mcpGrants.findFirst({ columns: { id: true } })
}

/** The app's database into every package's view, and down the chain, with no cast. */
async function appDatabaseIntoPackages(db: Database) {
  await Promise.all([core(db), ai(db), agents(db), mcp(db)])
  await db.transaction(async tx => {
    await Promise.all([core(tx), ai(tx), agents(tx), mcp(tx)])
  })
}

async function higherIntoLower(db: McpDatabase) {
  await Promise.all([core(db), ai(db), agents(db)])
  await db.transaction(async tx => {
    expectTypeOf(tx).toEqualTypeOf<McpDatabase>()
    await Promise.all([core(tx), ai(tx), agents(tx), mcp(tx)])
  })
}

async function lowerIntoHigherFails(db: AiDatabase) {
  // @ts-expect-error a kit-ai view has no kit-agents tables
  await agents(db)
}

async function shellRelationsAreNotAPackagesView(db: KitDatabase<CoreSchema>, app: Database) {
  // The shell composes `users`' `many()` fields (`relations.ts`), so the app's database has them…
  const full = await app.query.users.findFirst({ with: { memberships: true, agentRuns: true } })
  expectTypeOf<NonNullable<typeof full>['memberships']>().not.toBeNever()
  // …and kit-core's own view does not: the relation is the shell's, not the slice's. drizzle still
  // accepts the call and types the field `never`, so it is asserted here rather than left to a
  // reviewer.
  const row = await db.query.users.findFirst({ with: { memberships: true } })
  expectTypeOf<NonNullable<typeof row>['memberships']>().toBeNever()
}

// ---- kit-core's functions take its view --------------------------------------------------------

/** Typed like a function a later slice has not retyped yet: the app's whole database. */
declare function stillWide(db: Database): Promise<void>

/** A kit-core function takes the app's database, a higher view and a transaction of either. */
async function kitCoreTakesEveryHandle(app: Database, ai: AiDatabase) {
  await Promise.all([getSingleTenant(app), getSingleTenant(ai)])
  await app.transaction(tx => getSingleTenant(tx))
  await ai.transaction(tx => isUnitOff(tx, 't', 'u'))
}

/** A transaction opened on kit-core's view is the view: it passes on to kit-core with no cast. */
async function coreTxIntoCore(db: KitDatabase) {
  await db.transaction(async tx => {
    expectTypeOf(tx).toEqualTypeOf<KitDatabase>()
    await recordActivity(tx, {
      tenantId: 't',
      userId: 'u',
      type: 'tenant.created',
      subjectType: 'Tenant',
      subjectId: 't',
    })
    await getSingleTenant(tx)
  })
}

/** A view into a function still typed `Database` does not compile; `asAppDatabase` widens it. */
async function viewIntoWideFails(db: KitDatabase) {
  // @ts-expect-error kit-core's view is not the app's database
  await stillWide(db)
  await db.transaction(async tx => {
    // @ts-expect-error nor is a transaction opened on it
    await stillWide(tx)
    await stillWide(asAppDatabase(tx))
  })
  expectTypeOf(asAppDatabase(db)).toEqualTypeOf<Database>()
}

/** `withTenantScope` hands back the handle's own type: the app's stays the app's. */
async function tenantScopeKeepsTheCallersType(app: Database, view: KitDatabase) {
  await withTenantScope(app, 't', 'enforce', async sdb => {
    expectTypeOf(sdb).toEqualTypeOf<Database>()
    await stillWide(sdb)
  })
  await withTenantScope(view, 't', 'enforce', async sdb => {
    expectTypeOf(sdb).toEqualTypeOf<KitDatabase>()
  })
}

// ---- kit-ai's functions take their context's view ----------------------------------------------

const USAGE = {
  tenantId: 't',
  feature: 'chat',
  provider: 'anthropic' as const,
  model: 'm',
  usage: { inputTokens: 1, outputTokens: 1 },
}

/** A kit-ai function takes the app's database, kit-agents' view and a transaction of each. */
async function kitAiTakesEveryHandle(app: Database, agents: AgentsDatabase, ai: AiDatabase) {
  await Promise.all([reviewersOfFacts(app, 't', []), reviewersOfFacts(agents, 't', [])])
  await Promise.all([recordUsage(app, USAGE), recordUsage(agents, USAGE), recordUsage(ai, USAGE)])
  await app.transaction(tx => getPromptOverride(tx, 't', 'chat-system'))
  await agents.transaction(tx => reviewersOfFacts(tx, 't', []))
  await ai.transaction(async tx => {
    expectTypeOf(tx).toEqualTypeOf<AiDatabase>()
    await reviewersOfFacts(tx, 't', [])
    await recordUsage(tx, USAGE)
  })
}

/** The context views stack: a higher one fits a lower one, and a transaction keeps its view. */
async function aiContextsStack(knowledge: AiKnowledgeDatabase, inference: AiInferenceDatabase) {
  expectTypeOf<AiDatabase>().toExtend<AiKnowledgeDatabase>()
  expectTypeOf<AiKnowledgeDatabase>().toExtend<AiInferenceDatabase>()
  expectTypeOf<AiInferenceDatabase>().toExtend<AiSpendDatabase>()
  expectTypeOf<AiSpendDatabase>().toExtend<KitDatabase>()
  await knowledge.transaction(async tx => {
    expectTypeOf(tx).toEqualTypeOf<AiKnowledgeDatabase>()
    await recordUsage(tx, USAGE)
  })
  await getPromptOverride(knowledge, 't', 'chat-system')
  // @ts-expect-error the inference view has no knowledge tables
  await reviewersOfFacts(inference, 't', [])
}

/** kit-core's view into a kit-ai function does not compile, nor a lower context's. */
async function coreViewIntoAiFails(core: KitDatabase, spend: AiSpendDatabase) {
  // @ts-expect-error kit-core's view has no kit-ai tables
  await reviewersOfFacts(core, 't', [])
  // @ts-expect-error nor the ledger
  await recordUsage(core, USAGE)
  // @ts-expect-error the spend view has no prompt overrides
  await getPromptOverride(spend, 't', 'chat-system')
}

/** A kit-ai view into a function still typed `Database` does not compile; `asAppDatabase` widens it. */
async function aiViewIntoWideFails(ai: AiDatabase, knowledge: AiKnowledgeDatabase) {
  // @ts-expect-error kit-ai's view is not the app's database
  await stillWide(ai)
  await knowledge.transaction(async tx => {
    // @ts-expect-error nor is a transaction opened on a context's view
    await stillWide(tx)
    await stillWide(asAppDatabase(tx))
  })
}

// ---- kit-agents' and kit-mcp's functions take their views --------------------------------------

/** A kit-agents function takes the app's database, kit-mcp's view and a transaction of each. */
async function kitAgentsTakesEveryHandle(app: Database, mcp: McpDatabase, agents: AgentsDatabase) {
  await Promise.all([getRun(app, 't', 'r'), getRun(mcp, 't', 'r'), getRun(agents, 't', 'r')])
  await app.transaction(tx => lastEventSeq(tx, 't', 'r'))
  await mcp.transaction(tx => lastEventSeq(tx, 't', 'r'))
  await agents.transaction(async tx => {
    expectTypeOf(tx).toEqualTypeOf<AgentsDatabase>()
    await getRun(tx, 't', 'r')
    await lastEventSeq(tx, 't', 'r')
  })
}

/** A kit-mcp function takes the app's database and a transaction on its view. */
async function kitMcpTakesEveryHandle(app: Database, mcp: McpDatabase) {
  await getMcpSettings(app, 't')
  await app.transaction(tx => getMcpSettings(tx, 't'))
  await mcp.transaction(async tx => {
    expectTypeOf(tx).toEqualTypeOf<McpDatabase>()
    await getMcpSettings(tx, 't')
  })
}

/** A lower view into a kit-agents or kit-mcp function does not compile. */
async function lowerViewIntoAgentsAndMcpFails(ai: AiDatabase, agents: AgentsDatabase) {
  // @ts-expect-error kit-ai's view has no kit-agents tables
  await getRun(ai, 't', 'r')
  // @ts-expect-error nor does a transaction opened on it
  await ai.transaction(tx => lastEventSeq(tx, 't', 'r'))
  // @ts-expect-error kit-agents' view has no kit-mcp tables
  await getMcpSettings(agents, 't')
}

/** Their views into a function still typed `Database` do not compile; `asAppDatabase` widens. */
async function agentsAndMcpViewsIntoWideFail(agents: AgentsDatabase, mcp: McpDatabase) {
  // @ts-expect-error kit-agents' view is not the app's database
  await stillWide(agents)
  // @ts-expect-error nor is kit-mcp's
  await stillWide(mcp)
  await agents.transaction(async tx => {
    // @ts-expect-error nor a transaction on one
    await stillWide(tx)
    await stillWide(asAppDatabase(tx))
  })
}

// ---- the test kit, the platform and the SDK take their views and slices ------------------------

/** Their functions, by type only: never called, so nothing here loads the app. */
declare const kit: {
  auth: typeof auth
  testDb: typeof testDb
  mcp: typeof mcpHelpers
  facts: typeof facts
  agentRuns: typeof agentRuns
  cloudflare: typeof cloudflare
  cloudflareDb: typeof cloudflareDb
  secrets: typeof secrets
}

/** A published fixture takes the app's database, a higher view and a transaction; rows unchanged. */
async function testKitTakesEveryHandle(app: Database, ai: AiDatabase, mcp: McpDatabase) {
  await kit.auth.createTestUser(app)
  await kit.auth.createTestTenantWithUser(ai)
  await app.transaction(tx => kit.auth.linkUserToTenant(tx, 'u', 't'))
  await kit.testDb.cleanDatabase(mcp)
  await kit.mcp.connectMcp(app, {} as TestEnv, { tenantId: 't', userId: 'u' })
  await mcp.transaction(tx => kit.mcp.enableMcp(tx, 't', 'u'))
  await kit.agentRuns.runAgent({} as TestEnv, mcp, { tenantId: 't', agentKey: 'a', input: {} })
  expectTypeOf<Awaited<ReturnType<typeof auth.createTestUser>>>().toEqualTypeOf<
    typeof users.$inferSelect
  >()
  expectTypeOf<ReturnType<typeof testDb.setupTestDatabase>>().toEqualTypeOf<Database>()
}

/** A view below a fixture's own does not compile. */
async function lowerViewIntoTestKitFails(core: KitDatabase, inference: AiInferenceDatabase) {
  // @ts-expect-error kit-core's view has no MCP tables
  await kit.mcp.enableMcp(core, 't', 'u')
  // @ts-expect-error the inference view has no knowledge tables
  await kit.facts.seedEntity(inference, { tenantId: 't', name: 'n' })
  // @ts-expect-error kit-ai's view has no agent runs
  await kit.agentRuns.runAgent({} as TestEnv, inference, {
    tenantId: 't',
    agentKey: 'a',
    input: {},
  })
}

/** The platform takes kit-core's slice, the database env what the driver seam reads, the SDK the key. */
function platformAndSdkTakeTheirSlices(app: AppConfig, core: CoreConfig) {
  kit.cloudflare.cloudflarePlatform({}, app)
  kit.cloudflare.cloudflarePlatform({}, core)
  kit.cloudflareDb.cloudflareDatabaseEnv({}, app)
  kit.cloudflareDb.cloudflareDatabaseEnv({}, { DATABASE_URL: 'postgres://x' })
  void kit.secrets.sealSecret(app, 'x')
  void kit.secrets.signState({ OAUTH_ENCRYPTION_KEY: 'k' }, 'p', {})
  // @ts-expect-error a config without the R2 and bucket keys is not kit-core's slice
  kit.cloudflare.cloudflarePlatform({}, { DATABASE_URL: 'postgres://x' })
}

it('holds the type checks above (checked by `pnpm typecheck`)', () => {
  const checks = [
    appDatabaseIntoPackages,
    higherIntoLower,
    lowerIntoHigherFails,
    shellRelationsAreNotAPackagesView,
    kitCoreTakesEveryHandle,
    coreTxIntoCore,
    viewIntoWideFails,
    tenantScopeKeepsTheCallersType,
    kitAiTakesEveryHandle,
    aiContextsStack,
    coreViewIntoAiFails,
    aiViewIntoWideFails,
    kitAgentsTakesEveryHandle,
    kitMcpTakesEveryHandle,
    lowerViewIntoAgentsAndMcpFails,
    agentsAndMcpViewsIntoWideFail,
    testKitTakesEveryHandle,
    lowerViewIntoTestKitFails,
    platformAndSdkTakeTheirSlices,
  ]
  expect(checks).toHaveLength(19)
})
