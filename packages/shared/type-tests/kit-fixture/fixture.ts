/**
 * The kit's generic contracts against a FIXTURE registry (`./registry.ts`, one fake unit) — the
 * second program `pnpm --filter @rocketflare/shared typecheck` compiles them in
 * (`tsconfig.kit-fixture.json`). Each registered union gains the unit's members, and each builder
 * called with the same tuple answers the same types, so a union and its schema cannot disagree.
 */
import type { z } from 'zod'
import type { AgentKey, AgentKeyFrom } from '../../src/kit/agents'
import { buildAgentContracts } from '../../src/kit/agents'
import type { CoreFeatureName, FeatureName } from '../../src/kit/features'
import { buildFeatures } from '../../src/kit/features'
import type {
  CoreJobType,
  JobEnvelope,
  JobEnvelopeSchema,
  JobOf,
  JobType,
} from '../../src/kit/jobs'
import { buildJobSchemas } from '../../src/kit/jobs'
import type { CoreSubject, FeatureSubject, Subjects } from '../../src/kit/permissions'
import type { RegisteredUnits } from '../../src/kit/registry'
import type { Assert, Equal } from '../equal'
import './registry'
import { FIXTURE_UNITS } from './units'

const jobs = buildJobSchemas(FIXTURE_UNITS)
const agents = buildAgentContracts(FIXTURE_UNITS)
const features = buildFeatures(FIXTURE_UNITS)

export type Checks = [
  Assert<Equal<RegisteredUnits, typeof FIXTURE_UNITS>>,
  Assert<Equal<AgentKey, 'orders-reconcile'>>,
  Assert<Equal<AgentKey, AgentKeyFrom<typeof FIXTURE_UNITS>>>,
  Assert<Equal<z.infer<typeof agents.agentKeySchema>, AgentKey>>,
  Assert<Equal<JobType, CoreJobType | 'orders.sync'>>,
  Assert<Equal<z.infer<typeof jobs.jobEnvelopeSchema>, JobEnvelope>>,
  Assert<Equal<typeof jobs.jobEnvelopeSchema, JobEnvelopeSchema>>,
  Assert<Equal<JobOf<'orders.sync'>['payload'], { tenantId: string; orderId: string }>>,
  Assert<Equal<FeatureName, CoreFeatureName | 'orders-beta'>>,
  Assert<Equal<(typeof features.FEATURE_KEYS)[number], FeatureName>>,
  Assert<Equal<Subjects, CoreSubject | 'Order' | FeatureSubject>>,
]

// A handler table keyed by the registered union now demands the unit's type too.
export const handlers: { [T in JobType]: (job: JobOf<T>) => string } = {
  'email.send': job => job.payload.to,
  'activity.record': job => job.payload.type,
  'document.index': job => job.payload.documentId,
  'document.convert': job => job.payload.documentId,
  'document.reembed': job => job.payload.model,
  'chat.compact': job => job.payload.conversationId,
  'tenant.purge': job => job.payload.tenantId,
  'event.deliver': job => job.payload.subscriber,
  'knowledge.extract': job => job.payload.documentId,
  'document.contextualize': job => job.payload.documentId,
  'orders.sync': job => job.payload.orderId,
}
