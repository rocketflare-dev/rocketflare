/**
 * The readers that took the unit list as a parameter answer exactly what they answered when they
 * read the plugin barrel and the domain list themselves: the same API prefixes and worker-first
 * patterns, the same routes in the same order, the same tools per surface, the same prompts,
 * budgets, autonomy targets, inventory, egress report, requesters, placements and flags. The
 * fixture was written once, before the change, by the same reads over the old signatures; every
 * one here passes `kit.units`. Updated since, on purpose, for the response-headers middleware (one
 * more `ALL /*` after the security headers), `example-hr`'s policy search tool (its rows in
 * the tool lists, the inventory and the egress report), and each mount's middleware registered on
 * `prefix/*` alone (Hono's `/x/*` matches `/x` too, so the bare `ALL /x` twin ran it twice), and
 * the example-feature mount given as a loader (one `ALL /api/example-feature/*` for its routes),
 * and the relay's `/__internal` in the worker-first patterns (#418), and the build header on
 * `/api/*` after the tracer (`appBuildHeader`, one more `ALL /api/*`), and `example-sales`' routes
 * for its board and lead page (the funnel, one lead, its PATCH, delete, activity and qualify).
 * The example domains then left the kit's app for `packages/kit-examples`: their rows are dropped
 * from the record as it is read (`BEFORE`). The example agents left with them, as the
 * `example-agents` domain: their prompts, budget rows, chains and inventory entries are gone from
 * the record itself. The integrations routes (`/api/integrations`) joined it with their mount, and
 * the public callback beneath it (`/api/integrations/callback`) after the example plugin's hooks,
 * then the app's client metadata document beside the callback and the remote MCP servers' routes,
 * then the public webhook receiving routes after them (`/api/hooks/integrations`), and the
 * deliveries' list, detail and Replay in the integrations router (`/api/integrations/webhooks`),
 * then the endpoints' list and their secret rotation beside them,
 * and chat's approval routes (`/api/chat/conversations/:id/approvals/:approvalId`, and its `/continue`)
 * after its turn. A remote server's trust route (`PUT …/mcp/servers/:id/trust`) then left it: each
 * tool's choice replaced the trust, and editing a server (`PATCH …/mcp/servers/:id`) joined it
 * before its removal. A chat on a page then sends and continues on paths of its own
 * (`/api/chat/contexts/conversations/:id/…`). A person's own choices for a declared
 * integration's tools (`PUT /api/integrations/:integrationId/my-tools`) joined the integrations router.
 * Settings → Facts (`/api/ai/knowledge`) follows the documents' mount.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  assertBudgetTarget,
  budgetOverview,
  resolveBudgetChain,
} from '@rocketflare/kit-agents/budgets/budgets'
import { createAgentDirectory } from '@rocketflare/kit-agents/definition'
import { assertAutonomyTarget } from '@rocketflare/kit-agents/governance/autonomy-limits'
import { buildInventory } from '@rocketflare/kit-agents/governance/inventory'
import { knowledgeEntityTypes } from '@rocketflare/kit-ai/knowledge/facts/internal/registry'
import {
  buildAgentTools,
  openUnits,
  pluginKnowledgeSources,
  toolsFor,
  unitOfTool,
} from '@rocketflare/kit-ai/knowledge/tools'
import { installedToolUnits } from '@rocketflare/kit-ai/knowledge/tools/internal/tool-units'
import {
  listPrompts,
  promptDomain,
  promptKeys,
  promptOwner,
} from '@rocketflare/kit-ai/prompts/internal/registry'
import { readToolEgress, stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { offeredOn } from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import { apiPrefixes, workerFirstPatternsOf } from '@rocketflare/kit-core/http/api-prefixes'
import { unitPlacement } from '@rocketflare/kit-core/org/internal/domain-settings'
import { visibilityResources } from '@rocketflare/kit-core/permissions/internal/access'
import {
  authRequester,
  runRequester,
} from '@rocketflare/kit-core/permissions/internal/member-ability'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { contracts } from '@rocketflare/shared/contracts'
import { FEATURE_KEYS } from '@rocketflare/shared/features'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/api/index'
import { agentDirectory as appAgents } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import doors from '@/units/public-functions.json'
import {
  ADDED_FEATURE_KEYS,
  ADDED_PLUGINS,
  isMovedExample,
  shippedUnits,
  withoutMovedExamples,
} from './added-plugins'
import { emptyDatabase } from './fixtures/empty-database'

const RECORDED = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/units-readers-before.json'), 'utf8')
) as Record<string, unknown>
/** The record, less the example domains the kit's app no longer composes (`./added-plugins.ts`). */
const BEFORE = withoutMovedExamples(RECORDED)
{
  // What the drop cannot reach. `off`, `only` and `someClosed` act on the LAST unit, which was
  // `example-sales` when the record was written; a surface's tool count counted the examples'.
  const open = BEFORE.openUnits as Record<'all' | 'off' | 'only', string[]>
  open.off = open.all.slice(0, -1)
  open.only = open.all.slice(-1)
  const requester = BEFORE.requester as { someClosed: { domains: string[] } }
  requester.someClosed.domains = requester.someClosed.domains.slice(0, -1)
  const moved = (RECORDED.tools as string[][]).filter(t => isMovedExample(t[1] ?? '')).length
  const inventory = BEFORE.inventory as { surfaces: Record<string, { tools?: number }> }
  for (const surface of ['agents', 'chat'])
    (inventory.surfaces[surface] as { tools: number }).tools -= moved
}

// The kit's part only: an added plugin's units, agents and flags are its own, not a change here.
const agentDirectory = createAgentDirectory(
  Object.fromEntries(
    appAgents
      .keys()
      .filter(key => !ADDED_PLUGINS.has(appAgents.unitOf(key)))
      .map(key => [key, appAgents.get(key) as NonNullable<ReturnType<typeof appAgents.get>>])
  ),
  appAgents.unitOf
)
/** Kit units added after the fixture was written: probed apart from it. */
const ADDED_KIT_UNITS = new Set(['kit:chat', 'kit:knowledge', 'kit:integrations'])
const SHIPPED_FEATURE_KEYS = FEATURE_KEYS.filter(key => !ADDED_FEATURE_KEYS.has(key))
const shipped = (keys: readonly string[]) => keys.filter(key => !ADDED_FEATURE_KEYS.has(key))

async function compose() {
  const units = shippedUnits(kit.units)
  const env = createTestEnv()
  const cfg = loadConfig(env)
  const db = emptyDatabase()
  // Probed by id: the units the fixture knew. kit-ai's chat and knowledge units came later, as
  // kit units no domain-scoped reader accepts; `kit units added later` below checks them alone.
  const ids = [...units.map(u => u.id).filter(id => !ADDED_KIT_UNITS.has(id)), 'core', 'nope']
  const known = (fn: (id: string) => void) =>
    Object.fromEntries(
      ids.map(id => {
        try {
          fn(id)
          return [id, true]
        } catch {
          return [id, false]
        }
      })
    )
  const stub = { ...stubToolContext({ units, contracts }, loadConfig), db }
  const built = await buildAgentTools(stub)
  const surfaces: Record<string, unknown> = {}
  for (const surface of ['chat', 'agents', 'mcp'] as const) {
    surfaces[surface] = (await toolsFor(surface, stub)).map(t => [
      t.name,
      unitOfTool(t),
      t.surfaces ?? null,
    ])
    surfaces[`${surface}:offered`] = built.filter(t => offeredOn(t, surface)).map(t => t.name)
  }
  const unitIds = units.map(u => u.id).filter(id => !ADDED_KIT_UNITS.has(id))
  const requester = stub.requester
  if (!requester) throw new Error('the stub tool context carries a requester')
  const member = (domains: string[]) =>
    authRequester(
      {
        user: { id: 'u' },
        tenantUser: { role: 'member' },
        isGlobalAdmin: false,
        groups: [],
        domainRoles: {},
        domains,
      } as never,
      units
    )
  return {
    apiPrefixes: apiPrefixes(units),
    workerFirst: workerFirstPatternsOf(units),
    routes: createApp(units).routes.map(r => `${r.method} ${r.path}`),
    tools: built.map(t => [t.name, unitOfTool(t)]),
    surfaces,
    openUnits: {
      all: openUnits(stub).map(u => u.id),
      none: openUnits({ ...stub, requester: undefined }).map(u => u.id),
      off: openUnits({
        ...stub,
        requester: undefined,
        unitsOff: new Set(unitIds.slice(-1)),
      }).map(u => u.id),
      only: openUnits({ ...stub, requester: { ...requester, domains: unitIds.slice(-1) } }).map(
        u => u.id
      ),
    },
    knowledgeSources: await pluginKnowledgeSources(openUnits(stub), stub.scope, () => undefined),
    knowledgeEntityTypes: knowledgeEntityTypes(units).map(t => t.type),
    visibilityResources: visibilityResources(units).map(r => [r.key, r.usageKey]),
    prompts: promptKeys(units).map(key => [key, promptOwner(units, key), promptDomain(units, key)]),
    promptList: (await listPrompts(db, units, 't')).map(p => [
      p.definition.key,
      p.domain,
      p.visibility,
    ]),
    budgets: {
      overview: await budgetOverview(db, cfg, agentDirectory, units, 't'),
      chains: await Promise.all(
        agentDirectory
          .keys()
          .map(key => resolveBudgetChain(db, cfg, agentDirectory, units, 't', key))
      ),
      targets: known(id => assertBudgetTarget(agentDirectory, units, 'domain', id)),
    },
    autonomyTargets: known(id => assertAutonomyTarget(agentDirectory, units, 'domain', id)),
    inventory: await buildInventory({
      loadConfig,
      agents: agentDirectory,
      units,
      contracts,
      publicFunctions: doors.units,
    }),
    egress: await readToolEgress(
      installedToolUnits(units),
      stubToolContext({ units, contracts }, loadConfig)
    ),
    requester: {
      system: (await runRequester(db, cfg, { units, contracts }, 't', null)).scope,
      member: await runRequester(db, cfg, { units, contracts }, 't', 'u'),
      allOpen: member(unitIds),
      someClosed: member(unitIds.slice(0, -1)),
    },
    placement: Object.fromEntries(
      await Promise.all(ids.map(async id => [id, await unitPlacement(db, units, 't', id)]))
    ),
    // An added plugin's flag on by default resolves from the flag registry, not the list.
    tenantFeatures: {
      none: shipped(
        await tenantFeatures(db, { ...cfg, FEATURES_ENABLED: [] }, { units, contracts }, 't')
      ),
      all: shipped(
        await tenantFeatures(
          db,
          { ...cfg, FEATURES_ENABLED: [...SHIPPED_FEATURE_KEYS] },
          { units, contracts },
          't'
        )
      ),
    },
  }
}

describe("the units readers' composition", () => {
  it('is what it was before they took the list', async () => {
    const after = JSON.parse(JSON.stringify(await compose())) as Record<string, unknown>
    expect(Object.keys(after)).toEqual(Object.keys(BEFORE))
    for (const key of Object.keys(BEFORE)) expect.soft(after[key], key).toEqual(BEFORE[key])
  })

  it('treats the kit units added later as every kit unit: never a domain target, placed nowhere', async () => {
    const units = shippedUnits(kit.units)
    const db = emptyDatabase()
    for (const id of ADDED_KIT_UNITS) {
      expect(
        units.some(u => u.id === id),
        id
      ).toBe(true)
      expect(() => assertBudgetTarget(agentDirectory, units, 'domain', id), id).toThrow()
      expect(() => assertAutonomyTarget(agentDirectory, units, 'domain', id), id).toThrow()
      expect(await unitPlacement(db, units, 't', id), id).toEqual(
        await unitPlacement(db, units, 't', 'kit:ai')
      )
    }
  })
})
