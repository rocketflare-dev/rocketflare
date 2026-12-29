/**
 * What the kit's generic contracts (`src/kit/`) degrade to with NOTHING registered — the state a
 * sealed package is typechecked in alone (`tsconfig.kit.json`, a program this package's
 * `typecheck` script runs).
 *
 * Every closed union is the kit's own members only: core job types, core feature names, core
 * subjects. Agent keys are `never`, because every agent the kit ships is an example the app owns.
 * This file is outside `src/`, so the app's program (which registers its units) never sees it.
 */
import type {
  AgentInfo,
  AgentKey,
  AgentRun,
  AgentRunTimeline,
  AgentStats,
  CreateAgentRunRequest,
} from '../../src/registry/agents'
import { buildAgentContracts } from '../../src/registry/agents'
import type {
  CoreFeatureName,
  EffectiveFeaturesResponse,
  FeatureFlag,
  FeatureFlagEvaluation,
  FeatureName,
  TenantFeatureOverride,
} from '../../src/registry/features'
import { buildFeatureContracts, buildFeatures } from '../../src/registry/features'
import type { CoreJobType, JobEnvelope, JobOf, JobType } from '../../src/registry/jobs'
import { buildJobSchemas } from '../../src/registry/jobs'
import type { CoreSubject, FeatureSubject, Subjects } from '../../src/registry/permissions'
import { buildRealtime } from '../../src/registry/realtime'
import type { RegisteredBindings, RegisteredUnits } from '../../src/registry/registry'
import type { Assert, Equal } from '../equal'

export type Checks = [
  Assert<Equal<RegisteredUnits, readonly []>>,
  // No platform: a bindings object can be passed along, and every binding read off it is unknown.
  Assert<Equal<RegisteredBindings, Readonly<Record<string, unknown>>>>,
  Assert<Equal<RegisteredBindings['JOBS_QUEUE'], unknown>>,
  Assert<Equal<AgentKey, never>>,
  Assert<Equal<JobType, CoreJobType>>,
  Assert<Equal<JobEnvelope['type'], CoreJobType>>,
  Assert<Equal<FeatureName, CoreFeatureName>>,
  Assert<Equal<Subjects, CoreSubject | FeatureSubject>>,
  // A kit narrowing over a CORE type works alone: core variants are always registered members.
  Assert<Equal<JobOf<'document.index'>['payload']['documentId'], string>>,
  // The contracts that embed a key degrade with it: no agent key at all, the core flags only.
  Assert<Equal<AgentRun['agentKey'], never>>,
  Assert<Equal<AgentInfo['key'], never>>,
  Assert<Equal<CreateAgentRunRequest['agentKey'], never>>,
  Assert<Equal<AgentStats['agentKey'], never>>,
  Assert<Equal<AgentRunTimeline['children'][number]['agentKey'], never>>,
  Assert<Equal<AgentRunTimeline['run'], AgentRun>>,
  Assert<Equal<FeatureFlag['key'], CoreFeatureName>>,
  Assert<Equal<FeatureFlagEvaluation['key'], CoreFeatureName>>,
  Assert<Equal<TenantFeatureOverride['flagKey'], CoreFeatureName>>,
  Assert<Equal<EffectiveFeaturesResponse['features'], CoreFeatureName[]>>,
]

// The builders run over an empty tuple: the job union is still non-empty (core leads it), the
// agent keys are an empty list.
const jobs = buildJobSchemas([])
export const coreTypes: readonly CoreJobType[] = jobs.JOB_TYPES
const agents = buildAgentContracts([])
export const noKeys: readonly never[] = agents.AGENT_KEYS
const features = buildFeatures([])
export const coreFlags: readonly CoreFeatureName[] = features.FEATURE_KEYS
// The bound evaluator answers the core flags, and takes only a core key.
const featureContracts = buildFeatureContracts([])
const nobody = { tenantId: null, userId: null, environmentEnabled: [] }
export const on: CoreFeatureName[] = featureContracts.evaluateFeatures([], nobody)
// @ts-expect-error — not a flag this registry has
featureContracts.evaluateFlag('orders-beta', null, nobody)
export const accessRoots: string[][] = buildRealtime([]).REALTIME_INVALIDATIONS['access.changed']

// Generic code takes a TABLE keyed by the registered union, never a switch: alone it covers the
// core types, and in an app the same declaration demands every unit's too.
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
}
