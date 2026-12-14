// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/ai/agents.ts`. Do not edit: it is written from the kit's own file.
/**
 * Agent runtime contracts, composed for THIS app. The run lifecycle, the event shapes and every
 * schema that embeds the closed agent-key set are generic (`../kit/agents.ts`); this module
 * publishes `contracts.agents` (`../units.ts`, built by `buildAgentContracts` from the app's unit
 * tuple) under the names it always did. The example
 * agents' keys and input/output schemas are the app's own (`./example-agents.ts`, reached through
 * `../units.ts`, the composition module this file already reads).
 */

import type { AgentKeyFrom } from '@rocketflare/kit-contracts/registry/agents'
import type { z } from 'zod'
import { type CONTRACT_UNITS, contracts } from '../units'

export {
  ACTIVE_RUN_STATUSES,
  AGENT_EXHAUSTION_MODES,
  AGENT_RESUME_EVENT,
  AGENT_RUN_BATCH_MAX,
  AGENT_RUN_EVENT_DATA,
  AGENT_RUN_EVENT_TYPES,
  AGENT_VERSION_CHANGE_POLICIES,
  type AgentBudget,
  type AgentErrorEventData,
  type AgentExhaustionMode,
  type AgentHitl,
  type AgentMeta,
  type AgentPolicy,
  type AgentRunEvent,
  type AgentRunEventType,
  type AgentRunRequester,
  type AgentRunStatus,
  type AgentStatsQuery,
  type AgentStatusEventData,
  type AgentStepEventData,
  type AgentTextEventData,
  type AgentToolEndEventData,
  type AgentToolStartEventData,
  type AgentVersionChangePolicy,
  agentErrorEventDataSchema,
  agentPolicySchema,
  agentRunEventSchema,
  agentRunEventTypeSchema,
  agentRunRequesterSchema,
  agentRunStatusSchema,
  agentStatsQuerySchema,
  agentStatusEventDataSchema,
  agentStepEventDataSchema,
  agentTextEventDataSchema,
  agentToolEndEventDataSchema,
  agentToolStartEventDataSchema,
  type BindableAgentListQuery,
  bindableAgentListQuerySchema,
  CLAIMABLE_RUN_STATUSES,
  isRunActive,
  KIT_EVENTS,
  KIT_RUN_SETTLED_EVENT,
  MAX_INTERRUPT_ROUNDS,
  parseRunSubject,
  RUN_FOLLOW_UP_MAX_DEPTH,
  RUN_STREAM_FALLBACK_ATTEMPTS,
  RUN_STREAM_HEARTBEAT_MS,
  RUN_STREAM_IDLE_AFTER_TICKS,
  RUN_STREAM_IDLE_CAP_MS,
  RUN_STREAM_IDLE_MS,
  RUN_STREAM_MAX_MS,
  RUN_STREAM_POLL_MS,
  RUN_STREAM_SLOW_AFTER_TICKS,
  RUN_STREAM_SLOW_MS,
  RUN_STREAM_TAIL_LIMIT,
  RUN_SUBJECT_ID_MAX,
  type RunSettledPayload,
  type RunSubject,
  runSettledPayloadSchema,
  runSubjectIdSchema,
  runSubjectSchema,
  runSubjectTypeSchema,
  WORKFLOW_EVENT_TYPE_PATTERN,
} from '@rocketflare/kit-contracts/registry/agents'

/** The example agents' keys and their input/output schemas — the app's, not the kit's. */
export {
  CORE_AGENT_KEYS,
  RESEARCH_TOPIC_MAX_CHARS,
  RESEARCH_TOPIC_MAX_CITATIONS,
  type ResearchCitation,
  type ResearchTopicInput,
  type ResearchTopicOutput,
  researchCitationSchema,
  researchTopicInputSchema,
  researchTopicOutputSchema,
  SUMMARIZE_TEXT_MAX_CHARS,
  type SummarizeTextInput,
  type SummarizeTextOutput,
  summarizeTextInputSchema,
  summarizeTextOutputSchema,
  TRIAGE_RESEARCH_MAX_CHARS,
  TRIAGE_ROUTES,
  type TriageResearchInput,
  type TriageResearchOutput,
  triageResearchInputSchema,
  triageResearchOutputSchema,
} from '../units'

/**
 * The example agents' keys, then every plugin's and domain's, `agentKeySchema` over them — a
 * refined `z.string()` accepting exactly those keys — and every schema that embeds it
 * (`buildAgentContracts`, `../kit/agents.ts`). `agentRunTimelineSchema` is published by
 * `./agent-timeline.ts`.
 */
export const {
  AGENT_KEYS,
  agentKeySchema,
  agentInfoSchema,
  agentListResponseSchema,
  agentRunSchema,
  agentRunListItemSchema,
  createAgentRunResponseSchema,
  agentRunListQuerySchema,
  createAgentRunRequestSchema,
  bindableAgentSchema,
  bindableAgentListResponseSchema,
  createAgentRunBatchRequestSchema,
  agentRunBatchItemSchema,
  createAgentRunBatchResponseSchema,
  agentRunWithEventsSchema,
  agentStatsSchema,
  agentStatsResponseSchema,
  agentRunTimelineSchema,
} = contracts.agents

export type AgentKey = AgentKeyFrom<typeof CONTRACT_UNITS>
export type AgentInfo = z.infer<typeof agentInfoSchema>
export type AgentListResponse = z.infer<typeof agentListResponseSchema>
export type AgentRun = z.infer<typeof agentRunSchema>
export type AgentRunListItem = z.infer<typeof agentRunListItemSchema>
export type CreateAgentRunResponse = z.infer<typeof createAgentRunResponseSchema>
export type AgentRunListQuery = z.infer<typeof agentRunListQuerySchema>
export type CreateAgentRunRequest = z.infer<typeof createAgentRunRequestSchema>
export type BindableAgent = z.infer<typeof bindableAgentSchema>
export type BindableAgentListResponse = z.infer<typeof bindableAgentListResponseSchema>
export type CreateAgentRunBatchRequest = z.infer<typeof createAgentRunBatchRequestSchema>
export type AgentRunBatchItem = z.infer<typeof agentRunBatchItemSchema>
export type CreateAgentRunBatchResponse = z.infer<typeof createAgentRunBatchResponseSchema>
export type AgentRunWithEvents = z.infer<typeof agentRunWithEventsSchema>
export type AgentStats = z.infer<typeof agentStatsSchema>
export type AgentStatsResponse = z.infer<typeof agentStatsResponseSchema>
