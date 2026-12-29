/**
 * The kit's generic contracts against a FIXTURE registry (`./registry.ts`, one fake unit) — the
 * second program this package's `typecheck` script compiles them in
 * (`tsconfig.kit-fixture.json`). Each registered union gains the unit's members, and each builder
 * called with the same tuple answers the same types, so a union and its schema cannot disagree.
 */
import type { z } from 'zod'
import type {
  AgentInfo,
  AgentKey,
  AgentKeyFrom,
  AgentRun,
  AgentRunTimeline,
  AgentRunWithEvents,
  CreateAgentRunBatchRequest,
} from '../../src/registry/agents'
import { buildAgentContracts } from '../../src/registry/agents'
import type {
  CoreFeatureName,
  EffectiveFeaturesResponse,
  FeatureFlag,
  FeatureFlagEvaluation,
  FeatureName,
} from '../../src/registry/features'
import { buildFeatureContracts, buildFeatures } from '../../src/registry/features'
import type {
  CoreJobType,
  JobEnvelope,
  JobEnvelopeSchema,
  JobOf,
  JobType,
} from '../../src/registry/jobs'
import { buildJobSchemas } from '../../src/registry/jobs'
import type { CoreSubject, FeatureSubject, Subjects } from '../../src/registry/permissions'
import type { RegisteredBindings, RegisteredUnits } from '../../src/registry/registry'
import type { Assert, Equal } from '../equal'
import type { FixtureBindings } from './registry'
import { FIXTURE_UNITS } from './units'

const jobs = buildJobSchemas(FIXTURE_UNITS)
const agents = buildAgentContracts(FIXTURE_UNITS)
const features = buildFeatures(FIXTURE_UNITS)
const featureContracts = buildFeatureContracts(FIXTURE_UNITS)

export type Checks = [
  Assert<Equal<RegisteredUnits, typeof FIXTURE_UNITS>>,
  // The registered bindings are the app's type itself, not a copy: optional members stay optional.
  Assert<Equal<RegisteredBindings, FixtureBindings>>,
  Assert<Equal<RegisteredBindings['ORDERS_REGION'], string>>,
  Assert<Equal<RegisteredBindings['OPTIONAL_CACHE'], FixtureBindings['OPTIONAL_CACHE']>>,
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
  // Every contract that embeds a key gains the unit's, and the registered type IS the schema's.
  Assert<Equal<AgentRun['agentKey'], 'orders-reconcile'>>,
  Assert<Equal<z.infer<typeof agents.agentRunSchema>, AgentRun>>,
  Assert<Equal<z.infer<typeof agents.agentInfoSchema>, AgentInfo>>,
  Assert<Equal<z.infer<typeof agents.agentRunWithEventsSchema>, AgentRunWithEvents>>,
  Assert<
    Equal<z.infer<typeof agents.createAgentRunBatchRequestSchema>, CreateAgentRunBatchRequest>
  >,
  Assert<Equal<z.infer<typeof agents.agentRunTimelineSchema>, AgentRunTimeline>>,
  Assert<Equal<AgentRunTimeline['children'][number]['agentKey'], 'orders-reconcile'>>,
  Assert<Equal<FeatureFlag['key'], CoreFeatureName | 'orders-beta'>>,
  Assert<Equal<z.infer<typeof featureContracts.featureFlagSchema>, FeatureFlag>>,
  Assert<
    Equal<z.infer<typeof featureContracts.featureFlagEvaluationSchema>, FeatureFlagEvaluation>
  >,
  Assert<Equal<EffectiveFeaturesResponse['features'], FeatureName[]>>,
  Assert<Equal<Parameters<typeof featureContracts.evaluateFlag>[0], FeatureName>>,
  Assert<Equal<ReturnType<typeof featureContracts.evaluateFeatures>, FeatureName[]>>,
]

// A handler table keyed by the registered union now demands the unit's type too.
export const handlers: { [T in JobType]: (job: JobOf<T>) => string } = {
  'email.send': job => job.payload.emailId,
  'document.index': job => job.payload.documentId,
  'document.convert': job => job.payload.documentId,
  'document.reembed': job => job.payload.model,
  'chat.compact': job => job.payload.conversationId,
  'tenant.purge': job => job.payload.tenantId,
  'event.deliver': job => job.payload.subscriber,
  'knowledge.extract': job => job.payload.documentId,
  'knowledge.backfill': job => job.payload.tenantId,
  'document.contextualize': job => job.payload.documentId,
  'integrations.inbox': job => job.payload.inboxId,
  'integrations.outbound': job => job.payload.eventId,
  'integrations.list-tools': job => job.payload.connectionId,
  'orders.sync': job => job.payload.orderId,
}
