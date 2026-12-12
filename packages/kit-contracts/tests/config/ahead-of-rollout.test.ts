/**
 * The roles that see feature flags ahead of rollout (`RoleContractOptions.aheadOfRollout`, F51):
 * what the role contracts accept, and where the cohort sits in `evaluateFlagIn`. It runs ahead of
 * the ROLLOUT (`off`, any percentage, an `off` default), never of a SWITCH: the deployment's
 * environment gate and the organisation's override still decide.
 */
import { describe, expect, it } from 'vitest'
import {
  evaluateFlagIn,
  type FeatureDefinition,
  type FeatureEvaluationContext,
  type FeatureFlagEvaluationBase,
} from '../../src/registry/features'
import {
  buildRoleContracts,
  RoleDeclarationError,
  runsAheadOfRolloutIn,
} from '../../src/registry/roles'

const ADDED = { tester: { label: 'Tester', rank: 100, like: 'member' } } as const

describe('aheadOfRollout on the role contracts', () => {
  it('is empty unless the app names roles, and carries the ones it names', () => {
    expect(buildRoleContracts().aheadOfRollout).toEqual([])
    const roles = buildRoleContracts(ADDED, { aheadOfRollout: ['tester', 'owner', 'admin'] })
    expect(roles.aheadOfRollout).toEqual(['tester', 'owner', 'admin'])
    expect(runsAheadOfRolloutIn(roles, 'tester')).toBe(true)
    expect(runsAheadOfRolloutIn(roles, 'owner')).toBe(true)
    expect(runsAheadOfRolloutIn(roles, 'member')).toBe(false)
    expect(runsAheadOfRolloutIn(roles, 'support')).toBe(false)
    // No membership, or a role the app no longer declares, never runs ahead.
    expect(runsAheadOfRolloutIn(roles, null)).toBe(false)
    expect(runsAheadOfRolloutIn(roles, 'retired')).toBe(false)
  })

  it('refuses a role nobody declared and the platform’s visiting role', () => {
    expect(() => buildRoleContracts(ADDED, { aheadOfRollout: ['nobody' as 'tester'] })).toThrow(
      RoleDeclarationError
    )
    expect(() => buildRoleContracts(ADDED, { aheadOfRollout: ['support'] })).toThrow(
      /aheadOfRollout names "support", the platform's visiting role/
    )
  })
})

describe('evaluateFlagIn with the cohort', () => {
  const KEY = 'fixture'
  const flags = (over: Partial<FeatureDefinition> = {}) => ({
    [KEY]: {
      label: 'Fixture',
      description: 'A fixture flag.',
      defaultState: 'off',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
      ...over,
    } satisfies FeatureDefinition,
  })
  const row = (over: Partial<FeatureFlagEvaluationBase> = {}): FeatureFlagEvaluationBase => ({
    key: KEY,
    state: 'off',
    rolloutPercent: 0,
    rolloutUnit: 'tenant',
    override: null,
    ...over,
  })
  const ctx = (aheadOfRollout: boolean, environmentEnabled: string[] = []) =>
    ({
      tenantId: '00000000-0000-4000-8000-000000000001',
      userId: '00000000-0000-4000-8000-000000000002',
      environmentEnabled,
      aheadOfRollout,
    }) satisfies FeatureEvaluationContext

  it('runs ahead of an `off` default, an `off` flag and a 0% rollout', () => {
    for (const r of [null, row({ state: 'off' }), row({ state: 'rollout', rolloutPercent: 0 })]) {
      expect(evaluateFlagIn(flags(), KEY, r, ctx(true))).toBe(true)
      expect(evaluateFlagIn(flags(), KEY, r, ctx(false))).toBe(false)
    }
  })

  it('never runs past the organisation’s override', () => {
    expect(evaluateFlagIn(flags(), KEY, row({ state: 'on', override: false }), ctx(true))).toBe(
      false
    )
    // The override decides either way; the cohort adds nothing to an override that is on.
    expect(evaluateFlagIn(flags(), KEY, row({ override: true }), ctx(false))).toBe(true)
  })

  it('never runs past the environment gate', () => {
    const gated = flags({ environmentGated: true })
    expect(evaluateFlagIn(gated, KEY, row({ state: 'on' }), ctx(true))).toBe(false)
    expect(evaluateFlagIn(gated, KEY, null, ctx(true))).toBe(false)
    // Shipped by this deployment, the cohort runs ahead as anywhere else.
    expect(evaluateFlagIn(gated, KEY, row({ state: 'off' }), ctx(true, [KEY]))).toBe(true)
  })

  it('is no cohort when absent, and an unknown key is off for everyone', () => {
    const { aheadOfRollout: _, ...plain } = ctx(false)
    expect(evaluateFlagIn(flags(), KEY, row({ state: 'off' }), plain)).toBe(false)
    expect(evaluateFlagIn(flags(), 'missing' as typeof KEY, null, ctx(true))).toBe(false)
  })
})
