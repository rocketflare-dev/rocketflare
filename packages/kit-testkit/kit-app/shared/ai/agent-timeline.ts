// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/ai/agent-timeline.ts`. Do not edit: it is written from the kit's own file.
/**
 * The run inspector's contract: `GET /api/agents/runs/:id/timeline`, read by
 * The CLI's `agents inspect <runId>` and the admin run-timeline page.
 *
 * The entry kinds and the entry schema are generic (`../kit/agent-timeline.ts`). The timeline
 * itself embeds the run row and its children's agent keys, so it is one of the schemas
 * `buildAgentContracts` builds for the app's units — composed in `./agents.ts`, published here.
 */
import type { z } from 'zod'
import { agentRunTimelineSchema } from './agents'

export {
  AGENT_TIMELINE_ENTRY_KINDS,
  type AgentTimelineEntry,
  type AgentTimelineEntryKind,
  agentTimelineEntrySchema,
} from '@rocketflare/kit-contracts/registry/agent-timeline'

export { agentRunTimelineSchema }
export type AgentRunTimeline = z.infer<typeof agentRunTimelineSchema>
