/**
 * The app's contracts object (`@rocketflare/shared/contracts`) and the five composers that publish
 * from it: the composers' runtime names ARE the object's members, and the registered types generic
 * code reads (`@rocketflare/shared/kit/<module>`) are the very types the composers export, so
 * re-pointing a type import from a composer to `kit/*` changes no type. Each closed set stays the
 * exact union of what the units declare, never widened to `string`. The `expectTypeOf` lines are
 * checked by `pnpm typecheck`.
 */

import type { AgentKey, AgentKeyFrom, AgentRun } from '@rocketflare/kit-contracts/registry/agents'
import type { KitContracts, KitContractsFrom } from '@rocketflare/kit-contracts/registry/contracts'
import type { FeatureName, FeatureNameFrom } from '@rocketflare/kit-contracts/registry/features'
import type { JobEnvelope, JobInput, JobType } from '@rocketflare/kit-contracts/registry/jobs'
import type { Subjects, SubjectsFrom } from '@rocketflare/kit-contracts/registry/permissions'
import type { RealtimeEventType } from '@rocketflare/kit-contracts/registry/realtime'
import type { RegisteredUnits } from '@rocketflare/kit-contracts/registry/registry'
import type { AgentKey as ComposedAgentKey } from '@rocketflare/shared/ai/agents'
import * as agents from '@rocketflare/shared/ai/agents'
import { contracts } from '@rocketflare/shared/contracts'
import * as features from '@rocketflare/shared/features'
import type {
  JobEnvelope as ComposedEnvelope,
  JobInput as ComposedInput,
  JobType as ComposedJobType,
} from '@rocketflare/shared/jobs'
import * as jobs from '@rocketflare/shared/jobs'
import type {
  FeatureName as ComposedFeature,
  Subjects as ComposedSubjects,
} from '@rocketflare/shared/permissions'
import * as permissions from '@rocketflare/shared/permissions'
import * as realtime from '@rocketflare/shared/realtime'
import type { CONTRACT_UNITS } from '@rocketflare/shared/units'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'
import type { ClosedAgentKey } from './agent-keys'

describe('the contracts object, as types', () => {
  it('is the registered app’s contracts, built from the registered tuple', () => {
    expectTypeOf<RegisteredUnits>().toEqualTypeOf<typeof CONTRACT_UNITS>()
    expectTypeOf<typeof contracts>().toEqualTypeOf<KitContracts>()
    expectTypeOf<typeof contracts>().toEqualTypeOf<KitContractsFrom<typeof CONTRACT_UNITS>>()
  })

  it('gives kit/* the composers’ own types', () => {
    expectTypeOf<AgentKey>().toEqualTypeOf<ComposedAgentKey>()
    expectTypeOf<JobEnvelope>().toEqualTypeOf<ComposedEnvelope>()
    expectTypeOf<JobInput>().toEqualTypeOf<ComposedInput>()
    expectTypeOf<JobType>().toEqualTypeOf<ComposedJobType>()
    expectTypeOf<FeatureName>().toEqualTypeOf<ComposedFeature>()
    expectTypeOf<Subjects>().toEqualTypeOf<ComposedSubjects>()
    expectTypeOf<(typeof contracts.agents.AGENT_KEYS)[number]>().toEqualTypeOf<ComposedAgentKey>()
    expectTypeOf<z.infer<typeof contracts.agents.agentRunSchema>>().toEqualTypeOf<AgentRun>()
    expectTypeOf<z.infer<typeof contracts.jobs.jobEnvelopeSchema>>().toEqualTypeOf<JobEnvelope>()
    expectTypeOf<(typeof contracts.features.FEATURES)[number]>().toEqualTypeOf<FeatureName>()
  })

  it('keeps every closed set the exact union of the units’ declarations, never string', () => {
    expectTypeOf<AgentKey>().toEqualTypeOf<AgentKeyFrom<typeof CONTRACT_UNITS>>()
    expectTypeOf<FeatureName>().toEqualTypeOf<FeatureNameFrom<typeof CONTRACT_UNITS>>()
    expectTypeOf<Subjects>().toEqualTypeOf<SubjectsFrom<typeof CONTRACT_UNITS>>()
    expectTypeOf<string>().not.toExtend<ClosedAgentKey>()
    expectTypeOf<string>().not.toExtend<JobType>()
    expectTypeOf<string>().not.toExtend<FeatureName>()
    expectTypeOf<string>().not.toExtend<Subjects>()
    expectTypeOf<string>().not.toExtend<RealtimeEventType>()
    expectTypeOf<'not-a-member'>().not.toExtend<ClosedAgentKey | JobType | FeatureName | Subjects>()
  })
})

describe('the composers publish the object’s members', () => {
  it('jobs', () => {
    expect(jobs.JOB_VARIANTS).toBe(contracts.jobs.JOB_VARIANTS)
    expect(jobs.jobInputSchema).toBe(contracts.jobs.jobInputSchema)
    expect(jobs.jobEnvelopeSchema).toBe(contracts.jobs.jobEnvelopeSchema)
    expect(jobs.JOB_TYPES).toBe(contracts.jobs.JOB_TYPES)
  })

  it('agents: every composed name but `isAgentKey`, which the composer never published', () => {
    for (const [name, value] of Object.entries(contracts.agents)) {
      if (name === 'isAgentKey') continue
      expect((agents as Record<string, unknown>)[name], name).toBe(value)
    }
    expect('isAgentKey' in agents).toBe(false)
  })

  it('features and permissions: every composed name, one registry', () => {
    for (const [name, value] of Object.entries(contracts.features)) {
      if (name === 'FEATURES') continue
      expect((features as Record<string, unknown>)[name], name).toBe(value)
    }
    expect(permissions.FEATURES).toBe(contracts.features.FEATURES)
  })

  it('realtime', () => {
    expect(realtime.REALTIME_INVALIDATIONS).toBe(contracts.realtime.REALTIME_INVALIDATIONS)
    expect(realtime.invalidationsFor).toBe(contracts.realtime.invalidationsFor)
  })

  it('carries the unit tuple it was built from', async () => {
    const { CONTRACT_UNITS } = await import('@rocketflare/shared/units')
    expect(contracts.units).toBe(CONTRACT_UNITS)
  })
})
