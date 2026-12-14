/**
 * Grants, access defaults, deployment features, Home parts and upload targets over a unit list,
 * as `kit.units` hands it in (the kit's units first):
 *
 * - a kit unit's grants run on the TENANT role, whatever a domain grant names; a governed unit's
 *   on the role a grant raised there;
 * - no list an admin sees, and nothing a grant or a switch may name, holds a kit unit;
 * - every unit's `deploymentFeatures` joins `FEATURES_ENABLED`, the kit's included;
 * - each Home part is answered by the first unit declaring it;
 * - every core upload target is carried by exactly one kit unit (the check the keyed core table
 *   used to give), and the kit's targets come before any plugin's.
 */

import type { AppConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { AppAbility } from '@kit-app/shared/permissions'
import { kitKnowledgeUnit } from '@rocketflare/kit-ai/knowledge/unit'
import { CORE_UPLOAD_TARGETS } from '@rocketflare/kit-contracts/uploads'
import type { ServerUnit } from '@rocketflare/kit-sdk/plugin-types'
import { kitDefaultRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { Hono } from 'hono'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { deploymentFeatures } from '../../src/features/internal/resolve'
import { uploadTargets } from '../../src/files/upload-targets'
import { homeSectionsOf } from '../../src/home/home'
import { UnitsNotMountedError, unitsMiddleware, unitsOf } from '../../src/http/middleware/units'
import type { AppEnv } from '../../src/http/types'
import { grantableUnits } from '../../src/org/internal/domain-grants'
import { openDomainsFor, unitAccessDefaults } from '../../src/org/internal/domain-settings'
import { buildAbility, RoleMatrixMissingError, withCells } from '../../src/permissions/internal'
import { createKitCoreUnit } from '../../src/unit'
import { type CoreUnit, isGovernedUnit, KIT_UNIT_IDS } from '../../src/units/units'

/** A kit unit that declares everything an app could govern — none of it may reach a list. */
const kitFixture: CoreUnit = {
  id: 'kit:fixture',
  kind: 'kit',
  access: 'groups',
  dependsOn: ['example-hr'],
  grants: { member: can => can('read', 'Trace') },
  deploymentFeatures: () => ['kit-flag'],
  homeSections: { chat: async () => ({ ready: true }) },
}

const governedFixture: CoreUnit = {
  id: 'fixture-domain',
  kind: 'domain',
  access: 'groups',
  grants: {
    member: can => can('read', 'AiConfig'),
    admin: can => can('manage', 'AiConfig'),
  },
  deploymentFeatures: () => ['domain-flag'],
  homeSections: { chat: async () => ({ ready: false }) },
}

/**
 * Kit-core's unit, which carries the role matrix every ability is compiled from: a fixture one, so
 * what these grants add is measured against cells this file states, never the app's (an app may
 * give a member `read Trace`). The two member cells the assertions read are written out.
 */
const kitCore = createKitCoreUnit(
  withCells(kitDefaultRoleMatrix(), 'member', { Trace: [], AiConfig: ['read'] })
) as CoreUnit
const units = [kitFixture, governedFixture]
const member = (domainRoles: Record<string, 'admin'>): AppAbility =>
  buildAbility({ role: 'member', isGlobalAdmin: false, features: [], domainRoles }, [
    kitCore,
    ...units,
  ])

describe('grants over the units', () => {
  it('runs a kit unit on the tenant role, even when a domain grant names it', () => {
    expect(member({}).can('read', 'Trace')).toBe(true)
    // A grant row naming a kit unit raises nothing: the kit unit is nobody's to grant.
    expect(member({ 'kit:fixture': 'admin' }).can('read', 'Trace')).toBe(true)
    expect(member({ 'kit:fixture': 'admin' }).can('manage', 'AiConfig')).toBe(false)
  })

  it('runs a governed unit on the role a grant raised there', () => {
    expect(member({}).can('manage', 'AiConfig')).toBe(false)
    expect(member({ 'fixture-domain': 'admin' }).can('manage', 'AiConfig')).toBe(true)
  })

  it('runs no unit grant but the list’s', () => {
    const none = buildAbility({ role: 'member', isGlobalAdmin: false, features: [] }, [kitCore])
    expect(none.can('read', 'Trace')).toBe(false)
  })

  it('builds no ability from a list without the role matrix kit-core carries', () => {
    expect(() =>
      buildAbility({ role: 'member', isGlobalAdmin: false, features: [] }, [governedFixture])
    ).toThrow(RoleMatrixMissingError)
  })
})

describe('governed lists over the units', () => {
  it('leave every kit unit out', () => {
    expect(grantableUnits(units).map(u => u.id)).toEqual(['fixture-domain'])
    expect(unitAccessDefaults(units)).toEqual([{ id: 'fixture-domain', access: 'groups' }])
    const open = openDomainsFor(units, {
      tenantRole: 'member',
      bypass: true,
      grants: [{ domain: 'kit:fixture', role: 'admin' }],
      settings: [],
    })
    expect(open.domains).toEqual(['fixture-domain'])
  })

  it('leave every one of the app’s kit units out', () => {
    const kitIds: string[] = Object.values(KIT_UNIT_IDS)
    const governed = kit.units.filter(isGovernedUnit).map(u => u.id)
    expect(grantableUnits(kit.units).map(u => u.id)).toEqual(governed)
    expect(unitAccessDefaults(kit.units).map(u => u.id)).toEqual(governed)
    expect(governed.filter(id => kitIds.includes(id))).toEqual([])
  })
})

describe('deployment features over the units', () => {
  it('joins every unit’s, the kit’s included, after FEATURES_ENABLED', () => {
    const cfg = { FEATURES_ENABLED: ['core-flag'] } as unknown as AppConfig
    expect(deploymentFeatures(cfg, units)).toEqual(['core-flag', 'kit-flag', 'domain-flag'])
    expect(deploymentFeatures(cfg, [])).toEqual(['core-flag'])
  })
})

describe('Home parts over the units', () => {
  it('takes each part from the first unit that declares it', async () => {
    const sections = homeSectionsOf(units)
    expect(await sections.chat?.({} as never)).toEqual({ ready: true })
    expect(homeSectionsOf([governedFixture, kitFixture]).chat).toBe(
      governedFixture.homeSections?.chat
    )
  })

  it('wires the app’s chat, agents, knowledge and spend parts to the kit units', () => {
    const owners = Object.fromEntries(
      (['chat', 'agents', 'knowledge', 'spend'] as const).map(part => [
        part,
        kit.units.filter(u => u.homeSections?.[part]).map(u => u.id),
      ])
    )
    // Chat's and knowledge's parts are their units', which an app may leave out.
    const ifRegistered = (id: string) => (kit.units.some(u => u.id === id) ? [id] : [])
    expect(owners).toEqual({
      chat: ifRegistered(KIT_UNIT_IDS.chat),
      agents: [KIT_UNIT_IDS.agents],
      knowledge: ifRegistered(KIT_UNIT_IDS.knowledge),
      spend: [KIT_UNIT_IDS.ai],
    })
  })
})

describe('upload targets over the units', () => {
  it('carries every core target on exactly one kit unit, before any other target', () => {
    // `documents` is the knowledge unit's, which an app may leave out: then nothing carries it,
    // and an upload naming it is a 400 `unknown_upload_target`.
    const leftOut = kit.units.some(u => u.id === kitKnowledgeUnit.id)
      ? []
      : kitKnowledgeUnit.uploadTargetHandlers.map(t => t.id)
    const core = CORE_UPLOAD_TARGETS.filter(id => !leftOut.includes(id))
    const carriers = core.map(id =>
      kit.units.filter(u => u.uploadTargetHandlers?.some(t => t.id === id)).map(u => u.kind)
    )
    expect(carriers).toEqual(core.map(() => ['kit']))
    expect([...uploadTargets(kit.units).keys()].slice(0, core.length)).toEqual(core)
    expect(uploadTargets([]).size).toBe(0)
  })
})

describe('the request unit list', () => {
  function probe(mount: boolean) {
    const app = new Hono<AppEnv>()
    if (mount) app.use('*', unitsMiddleware(kit.units))
    app.get('/', c => c.json(unitsOf(c).map(u => u.id)))
    app.onError(err => new Response(err.name, { status: 500 }))
    return app.request('/')
  }

  it('hands a request the host list, the kit units first', async () => {
    const res = await probe(true)
    expect(await res.json()).toEqual(kit.units.map(u => u.id))
  })

  it('throws on a router mounted without it, never answering an empty list', async () => {
    const res = await probe(false)
    expect(res.status).toBe(500)
    expect(await res.text()).toBe(new UnitsNotMountedError().name)
  })
})

describe('the unit types', () => {
  it('lets every plugin and domain unit stand in a CoreUnit list', () => {
    expectTypeOf<ServerUnit>().toExtend<CoreUnit>()
  })
})
