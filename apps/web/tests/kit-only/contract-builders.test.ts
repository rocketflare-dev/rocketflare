/**
 * The kit's composed contracts, pinned to the kit's own makeup: the example agents, the
 * `example-feature` plugin and the `example-hr` / `example-sales` domains. The composers
 * (`packages/shared/src/{jobs,features,permissions,realtime}.ts`, `ai/agents.ts`) call the generic
 * builders in `packages/shared/src/kit/` with `CONTRACT_UNITS`; this file states what those calls
 * produce, as types (checked by `pnpm typecheck`) and at run time, and that the registry-derived
 * unions generic code sees are the same types.
 *
 * Kit-only because it names the kit's examples: a copy that deleted one has a different union,
 * and its own composition is proved by its own tests. What the contracts degrade to with nothing
 * registered is `packages/shared/type-tests/kit-alone/`, compiled by the shared package's typecheck.
 */
import { AGENT_KEYS, type AgentKey, agentKeySchema } from '@rocketflare/shared/ai/agents'
import { FEATURE_FLAGS, FEATURE_KEYS, featureNameSchema } from '@rocketflare/shared/features'
import { JOB_TYPES, type JobType, type jobEnvelopeSchema } from '@rocketflare/shared/jobs'
import type { AgentKey as RegisteredAgentKey } from '@rocketflare/shared/kit/agents'
import type { FeatureName as RegisteredFeatureName } from '@rocketflare/shared/kit/features'
import type {
  JobEnvelopeSchema,
  JobEnvelope as RegisteredJobEnvelope,
  JobType as RegisteredJobType,
} from '@rocketflare/shared/kit/jobs'
import type {
  CoreSubject,
  FeatureSubject,
  Subjects as RegisteredSubjects,
} from '@rocketflare/shared/kit/permissions'
import { FEATURES, type FeatureName, type Subjects } from '@rocketflare/shared/permissions'
import { REALTIME_INVALIDATIONS } from '@rocketflare/shared/realtime'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'

const EXAMPLE_AGENTS = ['summarize-text', 'research-topic', 'triage-research'] as const
const UNIT_AGENTS = ['example-feature.note-stats', 'example-sales.qualify-lead'] as const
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

describe('the composed contracts, as types', () => {
  it('names exactly the kit’s agent keys, job types, flags and subjects', () => {
    expectTypeOf<AgentKey>().toEqualTypeOf<
      (typeof EXAMPLE_AGENTS)[number] | (typeof UNIT_AGENTS)[number]
    >()
    expectTypeOf<z.infer<typeof agentKeySchema>>().toEqualTypeOf<AgentKey>()
    expectTypeOf<JobType>().toEqualTypeOf<(typeof CORE_JOBS)[number] | 'example-feature.ping'>()
    expectTypeOf<FeatureName>().toEqualTypeOf<
      (typeof CORE_FEATURE_KEYS)[number] | (typeof UNIT_FEATURES)[number]
    >()
    expectTypeOf<z.infer<typeof featureNameSchema>>().toEqualTypeOf<FeatureName>()
    expectTypeOf<Subjects>().toEqualTypeOf<
      CoreSubject | 'ExampleNote' | 'ExampleLeaveRequest' | 'ExampleLead' | FeatureSubject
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
})

describe('the composed contracts, at run time', () => {
  it('lists the example agents first, then each unit’s, and accepts only those', () => {
    expect(AGENT_KEYS).toEqual([...EXAMPLE_AGENTS, ...UNIT_AGENTS])
    for (const key of AGENT_KEYS) expect(agentKeySchema.safeParse(key).success, key).toBe(true)
    const refused = agentKeySchema.safeParse('no-such-agent')
    expect(refused.success).toBe(false)
    expect(refused.error?.issues[0]?.message).toBe('Unknown agent')
  })

  it('lists the core job types first, then each unit’s', () => {
    expect(JOB_TYPES).toEqual([...CORE_JOBS, 'example-feature.ping'])
  })

  it('merges every unit’s flags after the core ones', () => {
    expect(FEATURES).toEqual([...CORE_FEATURE_KEYS, ...UNIT_FEATURES])
    expect(new Set(FEATURE_KEYS)).toEqual(new Set(FEATURES))
    expect(Object.keys(FEATURE_FLAGS)).toEqual(FEATURE_KEYS)
    expect(featureNameSchema.safeParse('example-hr').success).toBe(true)
    expect(featureNameSchema.safeParse('no-such-flag').success).toBe(false)
  })

  it('adds no unit roots to access.changed: no kit unit declares one', () => {
    expect(REALTIME_INVALIDATIONS['access.changed']).toEqual([
      ['auth'],
      ['documents'],
      ['groups'],
      ['knowledge'],
      ['knowledge-review-count'],
      ['home'],
    ])
  })
})
