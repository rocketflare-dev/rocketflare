/**
 * The role matrix, pinned answer by answer across the move of the matrix from code into data.
 * The fixture (`fixtures/roles-golden-before.json`) was recorded from the code BEFORE the move,
 * when `abilities.ts` held the matrix as a literal of grant functions, so a difference here is a
 * behaviour change, never a refactor. Kit-only: it pins the kit's exact makeup (the example plugin
 * and domains included) and reads it without the plugins kit.yml's CI job adds (`./added-plugins.ts`).
 *
 * For every scenario it records, through the functions every surface builds its ability with:
 *
 * - `answers`: `can(action, subject)` for every action over every core subject, every unit subject
 *   the kit composes, every feature subject and one feature no flag names;
 * - `rules`: the compiled rules in canonical form — each rule split into `action subject` atoms,
 *   an atom dropped when `manage` on the same subject is present, sorted. With no inverted rule, no
 *   condition and no field rule (asserted for every scenario: `shape`), CASL answers a check by
 *   "some rule names the action, or `manage`, and the subject, or `all`", so rule ORDER and how
 *   subjects are grouped into rules cannot change an answer, and this form is the rule set's meaning;
 * - the browser's ability: the server's rules packed as `/auth/session` sends them and rebuilt the
 *   way the UI's `AbilityProvider` rebuilds them, answering exactly as the server's (asserted, not
 *   stored).
 *
 * Scenarios: `buildAbility` for every role and the global admin with and without a membership, over
 * four unit lists (the kit's units alone, with the example plugin, with the two example domains,
 * everything shipped), each feature on alone and all together, a domain grant raising each role in
 * each governed unit; `tenantAuthContext` (the API key, the CLI's key, an MCP token) for every role
 * with and without the platform flag, over the deployment's gated features, every flag forced on
 * and off for the tenant, each governed unit turned off, restricted to groups and granted; and
 * `runRequester` / `authRequester` / the plugin API's `memberCan` (an agent run's requester, a
 * public callback) over a scripted membership.
 *
 * `ROLES_GOLDEN_WRITE=1` rewrites the fixture: only ever on the code the fixture is meant to pin.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ACTIONS, type Actions, CORE_SUBJECTS } from '@rocketflare/shared/kit/permissions'
import { describe, expect, it } from 'vitest'
import { tenantAuthContext } from '@/api/middleware/auth'
import { authRequester, runRequester } from '@/api/services/member-ability'
import type { CoreUnit } from '@/api/units'
import { isGovernedUnit } from '@/api/units'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { buildAbility, type DomainRoles, packRules } from '@/permissions'
import { memberCan } from '@/plugins/api'
import { abilityFromPackedRules as uiAbilityFromPackedRules } from '@/ui/components/permissions/AbilityContext'
import { createTestEnv } from '../mocks/bindings'
import { ADDED_FEATURE_KEYS, ADDED_PLUGINS, shippedUnits } from './added-plugins'
import { scriptedDatabase } from './fixtures/scripted-database'

const FIXTURE = path.join(import.meta.dirname, 'fixtures/roles-golden-before.json')
const WRITE = process.env.ROLES_GOLDEN_WRITE === '1'

const env = createTestEnv()
const cfg = loadConfig(env)
const contracts = kit.contracts
const units = shippedUnits(kit.units)
const governed = units.filter(isGovernedUnit).map(u => u.id)
const featureKeys = contracts.features.FEATURE_KEYS.filter(k => !ADDED_FEATURE_KEYS.has(k))
const unitSubjects = contracts.units
  .filter(u => !ADDED_PLUGINS.has(u.id))
  .flatMap(u => [...((u as { subjects?: readonly string[] }).subjects ?? [])])
/** Every subject an answer is recorded for. */
const SUBJECTS: readonly string[] = [
  ...CORE_SUBJECTS,
  ...unitSubjects,
  ...featureKeys.map(k => `Feature:${k}`),
  'Feature:not-a-flag',
]

const UNIT_LISTS: Record<string, readonly CoreUnit[]> = {
  kitOnly: units.filter(u => u.kind === 'kit'),
  withExamplePlugin: units.filter(u => u.kind === 'kit' || u.id === 'example-feature'),
  withExampleDomains: units.filter(
    u => u.kind === 'kit' || u.id === 'example-hr' || u.id === 'example-sales'
  ),
  shipped: units,
}

const ROLES = ['owner', 'admin', 'member', 'support'] as const
type Role = (typeof ROLES)[number]
const PRINCIPALS: { name: string; role: Role | null; isGlobalAdmin: boolean }[] = [
  ...ROLES.flatMap(role => [
    { name: role, role, isGlobalAdmin: false },
    { name: `${role}+globalAdmin`, role, isGlobalAdmin: true },
  ]),
  { name: 'noMembership', role: null, isGlobalAdmin: false },
  { name: 'globalAdmin', role: null, isGlobalAdmin: true },
]

type Check = (action: Actions, subject: never) => boolean | Promise<boolean>

interface RuleLike {
  action: unknown
  subject?: unknown
  inverted?: boolean
  conditions?: unknown
  fields?: unknown
}
const list = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [String(v)])

/** The rule set's meaning: atoms, `manage` subsuming the other actions on its subject. */
function canonical(rules: readonly RuleLike[]): string[] {
  const atoms = new Set<string>()
  for (const r of rules) {
    for (const a of list(r.action)) for (const s of list(r.subject)) atoms.add(`${a} ${s}`)
  }
  return [...atoms]
    .filter(atom => {
      const [action, subject] = atom.split(' ')
      return action === 'manage' || !atoms.has(`manage ${subject}`)
    })
    .sort()
}

/** Inverted, conditional and field rules: none may exist for `canonical` to be the meaning. */
function shape(rules: readonly RuleLike[]) {
  return {
    inverted: rules.filter(r => r.inverted).length,
    conditional: rules.filter(r => r.conditions !== undefined).length,
    fields: rules.filter(r => r.fields !== undefined).length,
  }
}

async function answers(check: Check): Promise<string> {
  const out: string[] = []
  for (const s of SUBJECTS) {
    let bits = ''
    for (const a of ACTIONS) bits += (await check(a, s as never)) ? '1' : '0'
    out.push(`${s}:${bits}`)
  }
  return out.join(' ')
}

type Ability = ReturnType<typeof buildAbility>
const asCheck =
  (ability: Ability): Check =>
  (a, s) =>
    ability.can(a, s as never)

/** The server's ability, and that the browser's rebuilt from the same rules answers identically. */
async function probe(ability: Ability) {
  const server = await answers(asCheck(ability))
  const ui = uiAbilityFromPackedRules(packRules(ability))
  expect(await answers(asCheck(ui)), 'the browser rebuilds the same ability').toBe(server)
  expect(shape(ability.rules)).toEqual({ inverted: 0, conditional: 0, fields: 0 })
  return { rules: canonical(ability.rules), answers: server }
}

async function record(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}

  // ---- buildAbility: every principal over every unit list, features, domain grants ----------
  for (const [listName, unitList] of Object.entries(UNIT_LISTS)) {
    for (const p of PRINCIPALS) {
      out[`build|${listName}|${p.name}|none`] = await probe(
        buildAbility({ role: p.role, isGlobalAdmin: p.isGlobalAdmin, features: [] }, unitList)
      )
    }
  }
  const featureSets: Record<string, string[]> = {
    all: [...featureKeys],
    unknown: ['not-a-flag'],
    ...Object.fromEntries(featureKeys.map(k => [k, [k]])),
  }
  for (const p of PRINCIPALS) {
    for (const [setName, features] of Object.entries(featureSets)) {
      out[`build|shipped|${p.name}|features=${setName}`] = await probe(
        buildAbility({ role: p.role, isGlobalAdmin: p.isGlobalAdmin, features }, units)
      )
    }
    for (const unitId of governed) {
      for (const raised of ['admin', 'member'] as const) {
        const domainRoles: DomainRoles = { [unitId]: raised }
        out[`build|shipped|${p.name}|${unitId}=${raised}`] = await probe(
          buildAbility(
            { role: p.role, isGlobalAdmin: p.isGlobalAdmin, features: [], domainRoles },
            units
          )
        )
      }
    }
  }

  // ---- tenantAuthContext: API keys (the CLI's too) and MCP tokens -----------------------------
  const tenant = { id: '00000000-0000-4000-8000-000000000001', name: 'T', slug: 't' }
  const user = {
    id: '00000000-0000-4000-8000-000000000002',
    email: 'p@example.test',
    isGlobalAdmin: false,
  } as never
  const row = (key: string, override: boolean | null, state: 'on' | 'off' = 'off') => ({
    key,
    state,
    rolloutPercent: 0,
    rolloutUnit: 'tenant' as const,
    override,
  })
  type Variation = {
    gated?: boolean
    flagRows?: ReturnType<typeof row>[]
    domainGrants?: { domain: string; role: 'admin' | 'member' }[]
    domainSettings?: { domain: string; access: 'tenant' | 'groups' | null; enabled: boolean }[]
  }
  const variations: Record<string, Variation> = {
    base: {},
    gatedDeployed: { gated: true },
    ...Object.fromEntries(
      featureKeys.flatMap(k => [
        [`${k}=forcedOn`, { gated: true, flagRows: [row(k, true)] }],
        [`${k}=forcedOff`, { gated: true, flagRows: [row(k, false, 'on')] }],
        [`${k}=onNotDeployed`, { flagRows: [row(k, null, 'on')] }],
      ])
    ),
    ...Object.fromEntries(
      governed.flatMap(id => [
        [`${id}=off`, { domainSettings: [{ domain: id, access: null, enabled: false }] }],
        [`${id}=groups`, { domainSettings: [{ domain: id, access: 'groups', enabled: true }] }],
        [`${id}=grantAdmin`, { domainGrants: [{ domain: id, role: 'admin' }] }],
        [
          `${id}=groups+grantMember`,
          {
            domainSettings: [{ domain: id, access: 'groups', enabled: true }],
            domainGrants: [{ domain: id, role: 'member' }],
          },
        ],
      ])
    ),
  }
  for (const role of ROLES) {
    for (const isGlobalAdmin of [false, true]) {
      for (const [vName, v] of Object.entries(variations)) {
        const auth = await tenantAuthContext(
          { ...cfg, FEATURES_ENABLED: v.gated ? [...featureKeys] : [] },
          {
            units,
            contracts,
            user,
            tenant,
            role,
            groups: [],
            flagRows: v.flagRows ?? [],
            domainGrants: v.domainGrants ?? [],
            domainSettings: v.domainSettings ?? [],
            sessionId: 'key:golden',
            isGlobalAdmin,
          }
        )
        out[`tenantAuth|${role}${isGlobalAdmin ? '+globalAdmin' : ''}|${vName}`] = {
          ...(await probe(auth.ability)),
          features: auth.features,
          tenantUser: auth.tenantUser,
          isGlobalAdmin: auth.isGlobalAdmin,
          domainRoles: auth.domainRoles,
          domains: auth.domains,
          grantedDomains: auth.grantedDomains,
          requester: authRequester(auth, units),
        }
      }
    }
  }

  // ---- off a request: an agent run's requester, a plugin's public callback --------------------
  for (const role of ROLES) {
    for (const isGlobalAdmin of [false, true]) {
      const offRequest: Record<string, Variation> = {
        base: {},
        ...Object.fromEntries(
          governed.flatMap(id => [
            [`${id}=grantAdmin`, { domainGrants: [{ domain: id, role: 'admin' }] }],
            [`${id}=off`, { domainSettings: [{ domain: id, access: null, enabled: false }] }],
          ])
        ),
      }
      for (const [vName, v] of Object.entries(offRequest)) {
        const db = scriptedDatabase({
          tenant_users: [{ role, isGlobalAdmin, blockedAt: null, status: 'active' }],
          domain_grants: v.domainGrants ?? [],
          domain_settings: v.domainSettings ?? [],
        })
        const run = await runRequester(db, cfg, units, contracts, tenant.id, 'u')
        const name = `${role}${isGlobalAdmin ? '+globalAdmin' : ''}|${vName}`
        out[`runRequester|${name}`] = {
          answers: await answers(run.can),
          scope: run.scope,
          requester: run.requester,
        }
        if (vName === 'base') {
          const ctx = { db, config: cfg, env, units, contracts } as never
          out[`memberCan|${name}`] = await answers((a, s) =>
            memberCan(ctx, { tenantId: tenant.id, userId: 'u' }, a, s as never)
          )
        }
      }
    }
  }
  const nobody = scriptedDatabase({})
  out['runRequester|noMembership'] = {
    answers: await answers((await runRequester(nobody, cfg, units, contracts, tenant.id, 'u')).can),
  }
  out['runRequester|system'] = {
    answers: await answers(
      (await runRequester(nobody, cfg, units, contracts, tenant.id, null)).can
    ),
  }
  return out
}

/**
 * The stored form: each distinct answer string and rule list once, in a table, and each scenario
 * pointing into it (502 scenarios share 79 answer strings). `expand` undoes it before comparing.
 */
function compact(scenarios: Record<string, unknown>) {
  const answerTable: string[] = []
  const ruleTable: string[][] = []
  const indexOf = <T>(table: T[], value: T) => {
    const key = JSON.stringify(value)
    const at = table.findIndex(v => JSON.stringify(v) === key)
    return at >= 0 ? at : table.push(value) - 1
  }
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(scenarios)) {
    if (typeof value === 'string') {
      out[name] = { answers: indexOf(answerTable, value) }
      continue
    }
    const v = value as { answers: string; rules?: string[] }
    out[name] = {
      ...v,
      answers: indexOf(answerTable, v.answers),
      ...(v.rules ? { rules: indexOf(ruleTable, v.rules) } : {}),
    }
  }
  return { subjects: SUBJECTS, answerTable, ruleTable, scenarios: out }
}

function expand(stored: ReturnType<typeof compact>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(stored.scenarios)) {
    const v = value as { answers: number; rules?: number }
    out[name] = name.startsWith('memberCan|')
      ? stored.answerTable[v.answers]
      : {
          ...v,
          answers: stored.answerTable[v.answers],
          ...(v.rules === undefined ? {} : { rules: stored.ruleTable[v.rules] }),
        }
  }
  return out
}

describe('the role matrix, answer by answer', () => {
  it('answers every check, on every surface, exactly as before the matrix became data', async () => {
    const now = await record()
    if (WRITE) writeFileSync(FIXTURE, `${JSON.stringify(compact(now))}\n`)
    expect(existsSync(FIXTURE), 'run once with ROLES_GOLDEN_WRITE=1 on the pinned code').toBe(true)
    const stored = JSON.parse(readFileSync(FIXTURE, 'utf8'))
    expect(SUBJECTS).toEqual(stored.subjects)
    const before = expand(stored)
    expect(Object.keys(now).sort()).toEqual(Object.keys(before).sort())
    for (const [name, value] of Object.entries(now)) expect(value, name).toEqual(before[name])
  })
})
