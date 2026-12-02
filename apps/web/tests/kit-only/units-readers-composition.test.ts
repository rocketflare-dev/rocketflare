/**
 * The readers that took the unit list as a parameter answer exactly what they answered when they
 * read the plugin barrel and the domain list themselves: the same API prefixes and worker-first
 * patterns, the same routes in the same order, the same tools per surface, the same prompts,
 * budgets, autonomy targets, inventory, egress report, requesters, placements and flags. The
 * fixture was written once, before the change, by the same reads over the old signatures; every
 * one here passes `kit.units`.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { contracts } from '@rocketflare/shared/contracts'
import { FEATURE_KEYS } from '@rocketflare/shared/features'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/api/index'
import { visibilityResources } from '@/api/services/access'
import { assertAutonomyTarget } from '@/api/services/agents/autonomy-limits'
import { createAgentDirectory } from '@/api/services/agents/definition'
import { buildInventory } from '@/api/services/agents/inventory'
import { agentDirectory as appAgents } from '@/api/services/agents/registry'
import {
  buildAgentTools,
  openUnits,
  pluginKnowledgeSources,
  toolsFor,
  unitOfTool,
} from '@/api/services/ai/tools'
import { readToolEgress, stubToolContext } from '@/api/services/ai/tools/egress'
import { offeredOn } from '@/api/services/ai/tools/surfaces'
import { installedToolUnits } from '@/api/services/ai/tools/tool-units'
import { assertBudgetTarget, budgetOverview, resolveBudgetChain } from '@/api/services/budgets'
import { unitPlacement } from '@/api/services/domain-settings'
import { tenantFeatures } from '@/api/services/features'
import { knowledgeEntityTypes } from '@/api/services/knowledge/registry'
import { authRequester, runRequester } from '@/api/services/member-ability'
import { listPrompts, promptDomain, promptKeys, promptOwner } from '@/api/services/prompts'
import { apiPrefixes, workerFirstPatternsOf } from '@/api/utils/routes/api-prefixes'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import doors from '@/units/public-functions.json'
import { createTestEnv } from '../mocks/bindings'
import { ADDED_FEATURE_KEYS, ADDED_PLUGINS, shippedUnits } from './added-plugins'
import { emptyDatabase } from './fixtures/empty-database'

const BEFORE = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/units-readers-before.json'), 'utf8')
) as Record<string, unknown>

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
const SHIPPED_FEATURE_KEYS = FEATURE_KEYS.filter(key => !ADDED_FEATURE_KEYS.has(key))
const shipped = (keys: readonly string[]) => keys.filter(key => !ADDED_FEATURE_KEYS.has(key))

async function compose() {
  const units = shippedUnits(kit.units)
  const env = createTestEnv()
  const cfg = loadConfig(env)
  const db = emptyDatabase()
  const ids = [...units.map(u => u.id), 'core', 'nope']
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
  const unitIds = units.map(u => u.id)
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
    for (const key of Object.keys(BEFORE)) expect(after[key], key).toEqual(BEFORE[key])
  })
})
