/**
 * The role matrix, pinned answer by answer across the move of the matrix from code into data.
 * The fixture (`fixtures/roles-golden-before.json`) was recorded from the code BEFORE the move,
 * when `abilities.ts` held the matrix as a literal of grant functions, so a difference here is a
 * behaviour change, never a refactor. Kit-only: it pins the kit's exact makeup (the example plugin
 * included; the example domains' rows are dropped from the record, `withoutMovedRecord`) and reads it without the plugins kit.yml's CI job adds (`./added-plugins.ts`).
 *
 * For every scenario it records, through the functions every surface builds its ability with:
 *
 * - `answers`: `can(action, subject)` for every action over every core subject, every unit subject
 *   the kit composes, every feature subject and one feature no flag names;
 * - `rules`: the compiled rules in canonical form — each rule split into `action subject` atoms
 *   (a conditional one suffixed `when <fields>`), an atom dropped when `manage` on the same subject
 *   is present, sorted. With no inverted rule and no field rule, and conditions only where the
 *   matrix declares them (asserted for every scenario: `shape`), CASL answers a type-level check by
 *   "some rule names the action, or `manage`, and the subject, or `all`", so rule ORDER and how
 *   subjects are grouped into rules cannot change an answer, and this form is the rule set's meaning;
 * - the browser's ability: the server's rules packed as `/auth/session` sends them and rebuilt the
 *   way the UI's `AbilityProvider` rebuilds them, answering exactly as the server's (asserted, not
 *   stored).
 *
 * Scenarios: `buildAbility` for every role and the global admin with and without a membership, over
 * three unit lists (the kit's units alone, with the example plugin, everything shipped), each feature on alone and all together, a domain grant raising each role in
 * each governed unit; `tenantAuthContext` (the API key, the CLI's key, an MCP token) for every role
 * with and without the platform flag, over the deployment's gated features, every flag forced on
 * and off for the tenant, each governed unit turned off, restricted to groups and granted; and
 * `runRequester` / `authRequester` / the plugin API's `memberCan` (an agent run's requester, a
 * public callback) over a scripted membership.
 *
 * `ROLES_GOLDEN_WRITE=1` rewrites the fixture: only ever on the code the fixture is meant to pin.
 *
 * **Since the matrix took conditions** the member's own-record cells are conditional rules
 * (`MEMBER_CONDITIONAL`): the fixture still holds the answers recorded before, and the comparison
 * applies exactly that delta to every member scenario without the platform flag — the type-level
 * answers a conditional rule cannot help but give (`update`/`delete Document`, `delete File` now
 * "yes, for some record") and the rule atoms that became conditional. Every other answer of every
 * other scenario is compared unchanged. Which RECORD a member may act on is pinned by the
 * behaviour pins (`tests/api/*-pins.test.ts`), not here. **Since the matrix was made truthful** a
 * second delta (`MEMBER_TRUTHFUL`) takes the member's `read ApiKey` and `read ActivityEvent` away
 * the same way. A delta, not a rewrite: the fixture is the pre-data answers, and rewriting it would
 * record today's and then apply the deltas to them a second time.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  ACTIONS,
  type Actions,
  CORE_SUBJECTS,
} from '@rocketflare/kit-contracts/registry/permissions'
import { tenantAuthContext } from '@rocketflare/kit-core/http/middleware/auth'
import {
  buildAbility,
  type DomainRoles,
  packRules,
} from '@rocketflare/kit-core/permissions/internal'
import {
  authRequester,
  runRequester,
} from '@rocketflare/kit-core/permissions/internal/member-ability'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { memberCan } from '@rocketflare/kit-sdk/public'
import { abilityFromPackedRules as uiAbilityFromPackedRules } from '@rocketflare/kit-ui/components/permissions/AbilityContext'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import {
  ADDED_FEATURE_KEYS,
  ADDED_PLUGINS,
  isMovedExample,
  shippedUnits,
  withoutMovedExamples,
} from './added-plugins'
import { scriptedDatabase } from './fixtures/scripted-database'

const FIXTURE = path.join(import.meta.dirname, 'fixtures/roles-golden-before.json')
const WRITE = process.env.ROLES_GOLDEN_WRITE === '1'

const env = createTestEnv()
// `mcp` was gated when this was pinned: a deployment shipping no gated flag disables it now.
const cfg = { ...loadConfig(env), FEATURES_DISABLED: ['mcp'] }
const contracts = kit.contracts
const units = shippedUnits(kit.units)
const governed = units.filter(isGovernedUnit).map(u => u.id)
const featureKeys = contracts.features.FEATURE_KEYS.filter(k => !ADDED_FEATURE_KEYS.has(k))
const unitSubjects = contracts.units
  .filter(u => !ADDED_PLUGINS.has(u.id))
  .flatMap(u => [...((u as { subjects?: readonly string[] }).subjects ?? [])])
/** Every subject an answer is recorded for. */
const SUBJECTS: readonly string[] = [
  ...CORE_SUBJECTS.filter(
    s => !['Integration', 'IntegrationConnection', 'ExternalMember'].includes(s)
  ),
  ...unitSubjects,
  ...featureKeys.map(k => `Feature:${k}`),
  'Feature:not-a-flag',
]

const UNIT_LISTS: Record<string, readonly CoreUnit[]> = {
  kitOnly: units.filter(u => u.kind === 'kit'),
  withExamplePlugin: units.filter(u => u.kind === 'kit' || u.id === 'example-feature'),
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

/** `manage` on a subject (unconditional) subsumes every other atom on it. */
const subsume = (atoms: Iterable<string>): string[] => {
  const all = new Set(atoms)
  return [...all]
    .filter(atom => {
      const [action, subject] = atom.split(' ')
      return action === 'manage' || !all.has(`manage ${subject}`)
    })
    .sort()
}

/** The rule set's meaning: atoms, `manage` subsuming the other actions on its subject. */
function canonical(rules: readonly RuleLike[]): string[] {
  const atoms: string[] = []
  for (const r of rules) {
    const when =
      r.conditions && typeof r.conditions === 'object'
        ? ` when ${Object.keys(r.conditions).sort().join(',')}`
        : ''
    for (const a of list(r.action))
      for (const s of list(r.subject))
        if (!isAddedFlag(s) && !NEWER_SUBJECTS.includes(s)) atoms.push(`${a} ${s}${when}`)
  }
  return subsume(atoms)
}

/** `Feature:<key>` of a flag an added plugin declares: the plugin's, not the kit's. */
function isAddedFlag(subject: string): boolean {
  return subject.startsWith('Feature:') && ADDED_FEATURE_KEYS.has(subject.slice('Feature:'.length))
}

/** The subjects a default-matrix condition may sit on. */
const CONDITIONED = ['AgentRun', 'Document', 'File', 'Integration', 'IntegrationConnection']

/**
 * The integration subjects and `ExternalMember` are newer than the record: left out of every answer and rule atom here,
 * and pinned by `default-matrix.test.ts`, the roles table and the conformance suite.
 */
const NEWER_SUBJECTS = ['Integration', 'IntegrationConnection', 'ExternalMember']

/** Inverted and field rules: none. Conditional rules: only on the conditioned subjects. */
function shape(rules: readonly RuleLike[]) {
  return {
    inverted: rules.filter(r => r.inverted).length,
    fields: rules.filter(r => r.fields !== undefined).length,
    conditionalElsewhere: rules.filter(
      r => r.conditions !== undefined && !list(r.subject).every(s => CONDITIONED.includes(s))
    ).length,
  }
}

interface MemberDelta {
  /** Per subject, the type-level answers that move: action → [the bit recorded before, the bit now]. */
  answers: Record<string, Partial<Record<Actions, [string, string]>>>
  removedAtoms: string[]
  addedAtoms: string[]
}

/** The member's cells that became conditional: the answers and rule atoms that moved. */
const MEMBER_CONDITIONAL: MemberDelta = {
  answers: {
    Document: { update: ['0', '1'], delete: ['0', '1'] },
    File: { delete: ['0', '1'] },
  },
  removedAtoms: ['manage AgentRun'],
  addedAtoms: [
    'create AgentRun',
    'manage AgentRun when requestedByUserId',
    'update Document when ownerUserId',
    'delete Document when ownerUserId',
    'delete File when ownerUserId',
  ],
}

/**
 * The matrix made truthful: the member's `read ApiKey` and `read ActivityEvent` cells, which no
 * service ever honoured (keys need `manage ApiKey`; the feed and the audit refused a member by
 * role), are gone. Pinned by `tests/api/__pins__/role-rules-reads.json` too: nothing else moved.
 */
const MEMBER_TRUTHFUL: MemberDelta = {
  answers: { ApiKey: { read: ['1', '0'] }, ActivityEvent: { read: ['1', '0'] } },
  removedAtoms: ['read ApiKey', 'read ActivityEvent'],
  addedAtoms: [],
}

/** Every deliberate change to a plain member's answers since the fixture was recorded, in order. */
const MEMBER_DELTAS = [MEMBER_CONDITIONAL, MEMBER_TRUTHFUL]

/** Whether a scenario is a member's without the platform flag: the delta applies to it alone. */
const isPlainMember = (name: string) =>
  name.split('|')[name.startsWith('build|') ? 2 : 1] === 'member'

/** The answer string recorded before, moved by the member deltas (and each old bit asserted). */
function moveAnswers(name: string, before: string): string {
  return before
    .split(' ')
    .map(entry => {
      const at = entry.lastIndexOf(':')
      const subject = entry.slice(0, at)
      const bits = entry.slice(at + 1).split('')
      for (const delta of MEMBER_DELTAS) {
        const moves = delta.answers[subject]
        if (!moves) continue
        for (const [action, [was, now]] of Object.entries(moves) as [Actions, [string, string]][]) {
          const i = ACTIONS.indexOf(action)
          expect(bits[i], `${name}: ${action} ${subject} was recorded as ${was}`).toBe(was)
          bits[i] = now
        }
      }
      return `${subject}:${bits.join('')}`
    })
    .join(' ')
}

/** What a scenario recorded before must be now. */
function expectedNow(name: string, before: unknown): unknown {
  if (!isPlainMember(name)) return before
  if (typeof before === 'string') return moveAnswers(name, before)
  const v = before as { answers: string; rules?: string[] }
  let rules = v.rules
  for (const delta of MEMBER_DELTAS) {
    if (!rules) break
    const removed = delta.removedAtoms
    rules = subsume([...rules.filter(a => !removed.includes(a)), ...delta.addedAtoms])
  }
  return {
    ...v,
    answers: moveAnswers(name, v.answers),
    ...(rules ? { rules } : {}),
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
  // Which scenarios carry a condition at all is in the rules (`… when <fields>` atoms), compared.
  expect(shape(ability.rules)).toEqual({ inverted: 0, fields: 0, conditionalElsewhere: 0 })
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
          {
            ...cfg,
            FEATURES_ENABLED: v.gated ? [...featureKeys] : [],
            FEATURES_DISABLED: v.gated ? [] : ['mcp'],
          },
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
          features: auth.features.filter(k => !ADDED_FEATURE_KEYS.has(k)),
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
          tenant_users: [{ role, isGlobalAdmin, blockedAt: null }],
          // The tenant's status, read on its own since the invocation cache.
          tenants: [{ status: 'active', name: tenant.name }],
          domain_grants: v.domainGrants ?? [],
          domain_settings: v.domainSettings ?? [],
        })
        const run = await runRequester(db, cfg, { units, contracts }, tenant.id, 'u')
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
    answers: await answers(
      (await runRequester(nobody, cfg, { units, contracts }, tenant.id, 'u')).can
    ),
  }
  out['runRequester|system'] = {
    answers: await answers(
      (await runRequester(nobody, cfg, { units, contracts }, tenant.id, null)).can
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

/**
 * The record less the two example domains, which left the kit's app for `packages/kit-examples`
 * (`./added-plugins.ts`): their subjects and flags out of every answer string and rule list, and
 * the scenarios that named them (a grant in one, a flag of one, the unit list that held them) gone.
 */
function withoutMovedRecord(stored: ReturnType<typeof compact>): ReturnType<typeof compact> {
  const subjectOf = (entry: string) => entry.slice(0, entry.lastIndexOf(':'))
  return {
    subjects: stored.subjects.filter(s => !isMovedExample(s)),
    answerTable: stored.answerTable.map(a =>
      a
        .split(' ')
        .filter(entry => !isMovedExample(subjectOf(entry)))
        .join(' ')
    ),
    ruleTable: stored.ruleTable.map(rules => rules.filter(atom => !isMovedExample(atom))),
    scenarios: withoutMovedExamples(
      Object.fromEntries(
        Object.entries(stored.scenarios).filter(([name]) => !name.includes('|withExampleDomains|'))
      )
    ),
  }
}

describe('the role matrix, answer by answer', () => {
  it('answers every check, on every surface, exactly as before the matrix became data', async () => {
    const now = await record()
    if (WRITE) writeFileSync(FIXTURE, `${JSON.stringify(compact(now))}\n`)
    expect(existsSync(FIXTURE), 'run once with ROLES_GOLDEN_WRITE=1 on the pinned code').toBe(true)
    const stored = withoutMovedRecord(JSON.parse(readFileSync(FIXTURE, 'utf8')))
    expect(SUBJECTS).toEqual(stored.subjects)
    const before = expand(stored)
    expect(Object.keys(now).sort()).toEqual(Object.keys(before).sort())
    for (const [name, value] of Object.entries(now)) {
      expect(value, name).toEqual(expectedNow(name, before[name]))
    }
  })
})
