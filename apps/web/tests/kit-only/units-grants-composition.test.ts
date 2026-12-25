/**
 * The kit's grants, access, features, Home and upload-target composition, pinned across the move
 * of those readers onto `kit.units`. The fixture was generated from the code BEFORE the move —
 * the readers then took no list and read the plugin and domain barrels themselves — so a
 * difference here is a behaviour change, never a refactor. Kit-only: it pins the kit's exact
 * makeup (the example plugin included), which an app changes, and reads it without
 * the plugins kit.yml's CI job adds (`./added-plugins.ts`).
 *
 * - `grantable`, `accessDefaults`: what an admin may grant and restrict — the governed units only.
 * - `features`: the registry, and what the deployment ships with and without `FEATURES_ENABLED`.
 * - `grants`: the packed CASL rules for every role, with and without a domain grant per unit —
 *   compared in canonical form (`canonicalRules`) since the role matrix became data: the compile
 *   now emits one rule per cell in `CORE_SUBJECTS` order, so the rules are grouped and ordered
 *   differently while meaning the same. No rule is inverted, conditional or field-limited (also
 *   asserted), so CASL answers every check from the set of `action subject` pairs alone.
 * - `home`: which loader answers each part, and the summary's keys in order.
 * - `uploadTargets`: every target id, binding and size cap, in order.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createMongoAbility } from '@casl/ability'
import type { PackedRules } from '@rocketflare/kit-contracts/registry/permissions'
import { deploymentFeatures } from '@rocketflare/kit-core/features/internal/resolve'
import { uploadTargets } from '@rocketflare/kit-core/files/upload-targets'
import { homeSummary } from '@rocketflare/kit-core/home/home'
import { grantableUnits } from '@rocketflare/kit-core/org/internal/domain-grants'
import { unitAccessDefaults } from '@rocketflare/kit-core/org/internal/domain-settings'
import { buildAbility, packRules } from '@rocketflare/kit-core/permissions/internal'
import { isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FEATURE_FLAGS, FEATURE_KEYS } from '@rocketflare/shared/features'
import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { ADDED_FEATURE_KEYS, shippedUnits, withoutMovedExamples } from './added-plugins'

// The Home loaders answer a sentinel naming their part, so the test sees which loader the unit
// list wired to which part without a database.
vi.mock('../../../../packages/kit-agents/src/runs/home', () => ({
  homeAgents: async () => ({ part: 'agents' }),
}))
vi.mock('../../../../packages/kit-ai/src/knowledge/home-knowledge', () => ({
  homeKnowledge: async () => ({ part: 'knowledge' }),
}))
vi.mock('@rocketflare/kit-ai/models/internal/resolve', async orig => ({
  ...(await orig<object>()),
  readiness: async () => ({ chat: { ready: 'chat-ready' } }),
}))

/**
 * A packed rule set's meaning: its `action subject` pairs, a pair dropped when `manage` on the same
 * subject is present, sorted. Equal for two rule sets with no inverted, conditional or field rule
 * exactly when every check answers the same.
 */
function canonicalRules(packed: PackedRules): string[] {
  const atoms = new Set<string>()
  for (const [actions, subjects, conditions] of packed) {
    // A conditional rule keeps the fields its condition names: `manage AgentRun when requestedByUserId`.
    const when =
      conditions && typeof conditions === 'object'
        ? ` when ${Object.keys(conditions).sort().join(',')}`
        : ''
    for (const a of String(actions).split(',')) {
      for (const s of String(subjects).split(',')) atoms.add(`${a} ${s}${when}`)
    }
  }
  return [...atoms]
    .filter(atom => {
      const [action, subject] = atom.split(' ')
      return action === 'manage' || !atoms.has(`manage ${subject}`)
    })
    .sort()
}

/**
 * The member's cells that became conditional when the matrix took conditions: what the fixture
 * (recorded before) said, and what the default matrix says now. Every other key is unchanged.
 */
const MEMBER_CONDITIONAL = {
  removed: ['manage AgentRun'],
  added: [
    'create AgentRun',
    'manage AgentRun when requestedByUserId',
    'update Document when ownerUserId',
    'delete Document when ownerUserId',
    'delete File when ownerUserId',
  ],
}

/**
 * The matrix made truthful: the member's `read ApiKey` and `read ActivityEvent`, which no service
 * ever honoured, are gone. Applied after the conditional delta; nothing else moved.
 */
const MEMBER_TRUTHFUL = {
  removed: ['read ApiKey', 'read ActivityEvent'],
  added: [] as string[],
}

/** The record, less the example domains the kit's app no longer composes (`./added-plugins.ts`). */
const before = withoutMovedExamples(
  JSON.parse(
    readFileSync(path.join(import.meta.dirname, 'fixtures/units-grants-before.json'), 'utf8')
  )
)

const env = createTestEnv()
const cfg = loadConfig(env)
const units = shippedUnits(kit.units)
const governed = units.filter(isGovernedUnit)

describe('the kit composition across grants, features, Home and upload targets', () => {
  it('grants and restricts exactly the same units, and never a kit unit', () => {
    expect(grantableUnits(units)).toEqual(before.grantable)
    expect(unitAccessDefaults(units)).toEqual(before.accessDefaults)
  })

  it('ships the same features with the same flags', () => {
    const shipped = <K extends string>(keys: readonly K[]) =>
      keys.filter(k => !ADDED_FEATURE_KEYS.has(k))
    expect(
      shipped(FEATURE_KEYS).map(key => {
        const flag = FEATURE_FLAGS[key] as unknown as Record<string, unknown>
        return {
          key,
          environmentGated: flag.environmentGated,
          defaultState: flag.defaultState,
          defaultRolloutUnit: flag.defaultRolloutUnit,
        }
      })
    ).toEqual(before.features.registry)
    expect(shipped(deploymentFeatures({ ...cfg, FEATURES_ENABLED: [] }, units))).toEqual(
      before.features.deployedNone
    )
    expect(
      shipped(deploymentFeatures({ ...cfg, FEATURES_ENABLED: [...FEATURE_KEYS] }, units))
    ).toEqual(before.features.deployedAll)
    expect(units.filter(u => u.deploymentFeatures).map(u => u.id)).toEqual(
      before.features.unitsDeclaring
    )
  })

  it('builds the same rules for every role, with and without a grant in each unit', () => {
    const grants: Record<string, unknown> = {}
    for (const role of ['owner', 'admin', 'member', 'support'] as const) {
      for (const isGlobalAdmin of [false, true]) {
        grants[`${role}:${isGlobalAdmin}:none`] = packRules(
          buildAbility({ role, isGlobalAdmin, features: ['f1'], domainRoles: {} }, units)
        )
        for (const unit of governed) {
          grants[`${role}:${isGlobalAdmin}:${unit.id}=admin`] = packRules(
            buildAbility(
              { role, isGlobalAdmin, features: [], domainRoles: { [unit.id]: 'admin' } },
              units
            )
          )
        }
      }
    }
    grants['null:false:none'] = packRules(
      buildAbility({ role: null, isGlobalAdmin: false, features: [] }, units)
    )
    const canonical = (all: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(all).map(([k, packed]) => [k, canonicalRules(packed as PackedRules)])
      )
    const expected = canonical(before.grants)
    for (const [key, atoms] of Object.entries(expected)) {
      if (!key.startsWith('member:false:')) continue
      let now = atoms
      for (const delta of [MEMBER_CONDITIONAL, MEMBER_TRUTHFUL]) {
        now = [...now.filter(a => !delta.removed.includes(a)), ...delta.added].sort()
      }
      expected[key] = now
    }
    // The integration subjects and `ExternalMember` are newer than the record: their cells are pinned by
    // `default-matrix.test.ts`, the roles table and the conformance suite.
    const withoutNewer = Object.fromEntries(
      Object.entries(canonical(grants)).map(([key, atoms]) => [
        key,
        atoms.filter(atom => !/ (Integration(Connection)?|ExternalMember)( |$)/.test(atom)),
      ])
    )
    expect(withoutNewer).toEqual(expected)
    for (const [key, packed] of Object.entries(grants) as [string, PackedRules][]) {
      // `[actions, subjects, conditions?, inverted?, fields?]`: a condition on the member's own
      // records only, never an inverted or a field rule.
      const extra = packed.filter(rule => rule.length > 2)
      expect(extra.every(rule => rule.length === 3)).toBe(true)
      if (!key.startsWith('member:false:')) expect(extra).toEqual([])
    }
  })

  it('answers each Home part from the same loader, in the same order', async () => {
    const ability = createMongoAbility([
      { action: 'read', subject: 'Conversation' },
      { action: 'read', subject: 'AgentRun' },
      { action: 'read', subject: 'Document' },
    ] as never)
    const summary = await homeSummary(
      {
        db: {} as never,
        cfg,
        platform: { ai: null },
        auth: {
          tenantId: 't',
          features: [],
          ability,
          isGlobalAdmin: false,
          tenantUser: { role: 'member' },
        } as never,
      },
      units
    )
    expect({ keys: Object.keys(summary), summary }).toEqual(before.home)
  })

  it('offers the same upload targets, in the same order', () => {
    expect(
      [...uploadTargets(units).entries()].map(([id, t]) => ({
        id,
        targetId: t.id,
        binding: t.binding,
        maxBytes: t.maxBytes,
      }))
    ).toEqual(before.uploadTargets)
  })
})
