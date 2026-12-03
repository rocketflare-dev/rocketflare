/**
 * The kit's composed contracts, pinned to the kit's own makeup: the example agents, the
 * `example-feature` plugin and the `example-hr` / `example-sales` domains. The composers
 * (`packages/shared/src/{jobs,features,permissions,realtime}.ts`, `ai/agents.ts`) call the generic
 * builders in `packages/shared/src/kit/` with `CONTRACT_UNITS`; this file states what those calls
 * produce, as types (checked by `pnpm typecheck`) and at run time, and that the registry-derived
 * unions generic code sees are the same types.
 *
 * Kit-only because it names the kit's examples: a copy that deleted one has a different union,
 * and its own composition is proved by its own tests. A plugin installed on top of the kit (the
 * kit's CI plugins) adds its own keys to every union: they are expected too, read from the shared
 * barrel, so the kit's own makeup is still pinned exactly. What the contracts degrade to with nothing
 * registered is `packages/shared/type-tests/kit-alone/`, compiled by the shared package's typecheck.
 */

import type {
  AgentInfo as RegisteredAgentInfo,
  AgentKey as RegisteredAgentKey,
  AgentRun as RegisteredAgentRun,
  AgentRunTimeline as RegisteredAgentRunTimeline,
  AgentRunWithEvents as RegisteredAgentRunWithEvents,
  AgentStats as RegisteredAgentStats,
  CreateAgentRunRequest as RegisteredCreateAgentRunRequest,
} from '@rocketflare/kit-contracts/registry/agents'
import {
  evaluateFeaturesIn,
  evaluateFlagIn,
  type EffectiveFeaturesResponse as RegisteredEffectiveFeaturesResponse,
  type FeatureFlag as RegisteredFeatureFlag,
  type FeatureFlagEvaluation as RegisteredFeatureFlagEvaluation,
  type FeatureName as RegisteredFeatureName,
  type TenantFeatureOverride as RegisteredTenantFeatureOverride,
} from '@rocketflare/kit-contracts/registry/features'
import type {
  JobEnvelopeSchema,
  JobEnvelope as RegisteredJobEnvelope,
  JobType as RegisteredJobType,
} from '@rocketflare/kit-contracts/registry/jobs'
import type {
  CoreSubject,
  FeatureSubject,
  Subjects as RegisteredSubjects,
} from '@rocketflare/kit-contracts/registry/permissions'
import {
  type AgentRunTimeline,
  agentRunTimelineSchema,
} from '@rocketflare/shared/ai/agent-timeline'
import {
  AGENT_KEYS,
  type AgentInfo,
  type AgentKey,
  type AgentRun,
  type AgentRunWithEvents,
  type AgentStats,
  agentKeySchema,
  agentRunListQuerySchema,
  type CreateAgentRunRequest,
  createAgentRunBatchRequestSchema,
  createAgentRunRequestSchema,
} from '@rocketflare/shared/ai/agents'
import {
  type EffectiveFeaturesResponse,
  evaluateFeatures,
  evaluateFlag,
  FEATURE_FLAGS,
  FEATURE_KEYS,
  type FeatureFlag,
  type FeatureFlagEvaluation,
  featureFlagEvaluationSchema,
  featureNameSchema,
  type TenantFeatureOverride,
} from '@rocketflare/shared/features'
import { JOB_TYPES, type JobType, type jobEnvelopeSchema } from '@rocketflare/shared/jobs'
import { FEATURES, type FeatureName, type Subjects } from '@rocketflare/shared/permissions'
import {
  type AgentKeyOf,
  type FeatureKeyOf,
  type JobTypeOf,
  type SHARED_PLUGINS,
  type SubjectOf,
  sharedPlugins,
} from '@rocketflare/shared/plugins'
import type { exampleFeatureShared } from '@rocketflare/shared/plugins/example-feature/index'
import { REALTIME_INVALIDATIONS } from '@rocketflare/shared/realtime'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'

const EXAMPLE_AGENTS = ['summarize-text', 'research-topic', 'triage-research'] as const
const UNIT_AGENTS = [
  'example-feature.note-stats',
  'example-sales.qualify-lead',
  'example-sales.lead-follow-up',
] as const
const CORE_JOBS = [
  'email.send',
  'activity.record',
  'document.index',
  'document.convert',
  'document.reembed',
  'chat.compact',
  'tenant.purge',
  'event.deliver',
  'knowledge.extract',
  'document.contextualize',
] as const
const CORE_FEATURE_KEYS = ['knowledge-facts', 'mcp', 'knowledge-context'] as const
const UNIT_FEATURES = ['example-feature', 'example-hr', 'example-sales'] as const

/** The plugins installed beside the vendored `example-feature`: none in the kit as it ships. */
type Installed = Exclude<(typeof SHARED_PLUGINS)[number], typeof exampleFeatureShared>
const installed = sharedPlugins.filter(p => p.id !== 'example-feature')
const installedIds = installed.map(p => p.id)
// A plugin namespaces a key with its id: `<id>.x`, or the id itself (one agent named after it).
const ofInstalled = (key: string) => installedIds.some(id => key === id || key.startsWith(`${id}.`))
/** A list without the keys an installed plugin added, in the order it was composed. */
const kitOwn = (keys: readonly string[], theirs: (key: string) => boolean = ofInstalled) =>
  keys.filter(key => !theirs(key))

describe('the composed contracts, as types', () => {
  it('names exactly the kit’s agent keys, job types, flags and subjects', () => {
    expectTypeOf<AgentKey>().toEqualTypeOf<
      (typeof EXAMPLE_AGENTS)[number] | (typeof UNIT_AGENTS)[number] | AgentKeyOf<Installed>
    >()
    expectTypeOf<z.infer<typeof agentKeySchema>>().toEqualTypeOf<AgentKey>()
    expectTypeOf<JobType>().toEqualTypeOf<
      (typeof CORE_JOBS)[number] | 'example-feature.ping' | JobTypeOf<Installed>
    >()
    expectTypeOf<FeatureName>().toEqualTypeOf<
      (typeof CORE_FEATURE_KEYS)[number] | (typeof UNIT_FEATURES)[number] | FeatureKeyOf<Installed>
    >()
    expectTypeOf<z.infer<typeof featureNameSchema>>().toEqualTypeOf<FeatureName>()
    expectTypeOf<Subjects>().toEqualTypeOf<
      | CoreSubject
      | 'ExampleNote'
      | 'ExampleLeaveRequest'
      | 'ExampleLead'
      | FeatureSubject
      | SubjectOf<Installed>
    >()
  })

  it('gives generic code, through the registry, the very same types', () => {
    expectTypeOf<RegisteredAgentKey>().toEqualTypeOf<AgentKey>()
    expectTypeOf<RegisteredJobType>().toEqualTypeOf<JobType>()
    expectTypeOf<RegisteredJobEnvelope>().toEqualTypeOf<z.infer<typeof jobEnvelopeSchema>>()
    expectTypeOf<JobEnvelopeSchema>().toEqualTypeOf<typeof jobEnvelopeSchema>()
    expectTypeOf<RegisteredFeatureName>().toEqualTypeOf<FeatureName>()
    expectTypeOf<RegisteredSubjects>().toEqualTypeOf<Subjects>()
  })

  it('carries the closed keys into every contract that embeds them, on both sides', () => {
    expectTypeOf<AgentRun['agentKey']>().toEqualTypeOf<AgentKey>()
    expectTypeOf<AgentRunTimeline['children'][number]['agentKey']>().toEqualTypeOf<AgentKey>()
    expectTypeOf<FeatureFlag['key']>().toEqualTypeOf<FeatureName>()
    expectTypeOf<EffectiveFeaturesResponse['features']>().toEqualTypeOf<FeatureName[]>()
    expectTypeOf<typeof evaluateFlag>().parameter(0).toEqualTypeOf<FeatureName>()
    expectTypeOf<typeof evaluateFeatures>().returns.toEqualTypeOf<FeatureName[]>()
    expectTypeOf<RegisteredAgentInfo>().toEqualTypeOf<AgentInfo>()
    expectTypeOf<RegisteredAgentRun>().toEqualTypeOf<AgentRun>()
    expectTypeOf<RegisteredAgentRunWithEvents>().toEqualTypeOf<AgentRunWithEvents>()
    expectTypeOf<RegisteredAgentStats>().toEqualTypeOf<AgentStats>()
    expectTypeOf<RegisteredCreateAgentRunRequest>().toEqualTypeOf<CreateAgentRunRequest>()
    expectTypeOf<RegisteredAgentRunTimeline>().toEqualTypeOf<AgentRunTimeline>()
    expectTypeOf<RegisteredFeatureFlag>().toEqualTypeOf<FeatureFlag>()
    expectTypeOf<RegisteredFeatureFlagEvaluation>().toEqualTypeOf<FeatureFlagEvaluation>()
    expectTypeOf<RegisteredTenantFeatureOverride>().toEqualTypeOf<TenantFeatureOverride>()
    expectTypeOf<RegisteredEffectiveFeaturesResponse>().toEqualTypeOf<EffectiveFeaturesResponse>()
  })
})

describe('the composed contracts, at run time', () => {
  it('lists the example agents first, then each unit’s, and accepts only those', () => {
    expect(kitOwn(AGENT_KEYS)).toEqual([...EXAMPLE_AGENTS, ...UNIT_AGENTS])
    for (const key of AGENT_KEYS) expect(agentKeySchema.safeParse(key).success, key).toBe(true)
    const refused = agentKeySchema.safeParse('no-such-agent')
    expect(refused.success).toBe(false)
    expect(refused.error?.issues[0]?.message).toBe('Unknown agent')
  })

  it('refuses an unknown agent at every request that names one', () => {
    expect(createAgentRunRequestSchema.safeParse({ agentKey: 'nope', input: {} }).success).toBe(
      false
    )
    expect(
      createAgentRunBatchRequestSchema.safeParse({ agentKey: 'nope', inputs: [1] }).success
    ).toBe(false)
    expect(agentRunListQuerySchema.safeParse({ agentKey: 'nope' }).success).toBe(false)
    expect(agentRunListQuerySchema.safeParse({ agentKey: AGENT_KEYS[0] }).success).toBe(true)
    const child = {
      id: crypto.randomUUID(),
      status: 'queued',
      createdAt: new Date(),
      finishedAt: null,
    }
    const timeline = agentRunTimelineSchema.shape.children.element
    expect(timeline.safeParse({ ...child, agentKey: 'nope' }).success).toBe(false)
    expect(timeline.safeParse({ ...child, agentKey: AGENT_KEYS[0] }).success).toBe(true)
  })

  it('evaluates flags with the app’s registry bound, as the generic evaluator does with it', () => {
    const ctx = { tenantId: 't-1', userId: 'u-1', environmentEnabled: [] }
    const rows = FEATURE_KEYS.map(key =>
      featureFlagEvaluationSchema.parse({
        key,
        state: 'rollout',
        rolloutPercent: 50,
        rolloutUnit: 'tenant',
        override: null,
      })
    )
    expect(evaluateFeatures(rows, ctx)).toEqual(evaluateFeaturesIn(FEATURE_FLAGS, rows, ctx))
    for (const row of rows)
      expect(evaluateFlag(row.key, row, ctx)).toBe(evaluateFlagIn(FEATURE_FLAGS, row.key, row, ctx))
    expect(featureFlagEvaluationSchema.safeParse({ ...rows[0], key: 'nope' }).success).toBe(false)
  })

  it('lists the core job types first, then each unit’s', () => {
    expect(kitOwn(JOB_TYPES)).toEqual([...CORE_JOBS, 'example-feature.ping'])
  })

  it('merges every unit’s flags after the core ones', () => {
    const theirFeatures = new Set(installed.flatMap(p => Object.keys(p.features ?? {})))
    expect(kitOwn(FEATURES, key => theirFeatures.has(key))).toEqual([
      ...CORE_FEATURE_KEYS,
      ...UNIT_FEATURES,
    ])
    expect(new Set(FEATURE_KEYS)).toEqual(new Set(FEATURES))
    expect(Object.keys(FEATURE_FLAGS)).toEqual(FEATURE_KEYS)
    expect(featureNameSchema.safeParse('example-hr').success).toBe(true)
    expect(featureNameSchema.safeParse('no-such-flag').success).toBe(false)
  })

  it('adds no unit roots to access.changed: no kit unit declares one', () => {
    const theirRoot = (root: readonly unknown[]) =>
      installedIds.some(id => String(root[0]).startsWith(`${id}:`))
    expect(REALTIME_INVALIDATIONS['access.changed'].filter(root => !theirRoot(root))).toEqual([
      ['auth'],
      ['documents'],
      ['groups'],
      ['knowledge'],
      ['knowledge-review-count'],
      ['home'],
    ])
  })
})
