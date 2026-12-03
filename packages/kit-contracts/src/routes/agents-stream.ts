/**
 * `/api/agents/runs/:id/agui*` — a run projected into AG-UI (`route:agents`): the snapshot and the
 * live tail.
 *
 * Its own module because AG-UI's schemas come from `@ag-ui/core`, which must stay out of the
 * eager shell: the agents contracts (`./agents`) are read by hooks the shell loads at start, these
 * only by the run page, which is lazy.
 *
 * **What a stream contract says.** `answer: 'sse'`: the body is `text/event-stream`, every frame
 * one `data:` line holding one event that parses with `response` (no `event:` line; a frame this
 * build does not know is dropped by the reader, never thrown). `stream` says how it ends:
 * `terminal`, the event types after which the server sends nothing more for the run; `onClose`,
 * what a close with no terminal event means — here `reconnect` (a redeploy, the server's idle or
 * duration cap, a dropped connection), resuming from `cursor`, the query parameter that takes the
 * SSE `id:` of the last frame received. Everything that can fail does so BEFORE the first frame,
 * as the shared JSON envelope with the status `errors` lists; after it, a failure is a close.
 */
import { agentRunAguiResponseSchema, kitAguiEventSchema } from '../ai/agui'
import { agentRunStreamQuerySchema } from '../registry/agents'
import { defineRoute, type RouteError } from './contract'

const NO_RUN: RouteError = {
  status: 404,
  code: 'not_found',
  when: 'the caller can see no run with the id',
}

/**
 * `GET /api/agents/runs/:id/agui`: the run's durable events projected into AG-UI, and `lastSeq`,
 * the cursor the stream resumes from. Plain JSON.
 */
export const agentRunAguiRoute = defineRoute({
  id: 'agents.runs.agui',
  method: 'GET',
  path: '/api/agents/runs/:id/agui',
  response: agentRunAguiResponseSchema,
  errors: [NO_RUN],
})

/**
 * `GET /api/agents/runs/:id/agui/stream?afterSeq`: the same projection, live, from the row after
 * `afterSeq`. A settled or parked run's stream sends what is left and its terminal event, then
 * closes; a running one's stays open until the run settles or the server's caps close it. GET, so
 * a third-party client may open it with an `EventSource` (`Last-Event-ID` is honoured; `afterSeq`
 * wins).
 */
export const agentRunAguiStreamRoute = defineRoute({
  id: 'agents.runs.agui.stream',
  method: 'GET',
  path: '/api/agents/runs/:id/agui/stream',
  query: agentRunStreamQuerySchema,
  response: kitAguiEventSchema,
  answer: 'sse',
  stream: { terminal: ['RUN_FINISHED', 'RUN_ERROR'], onClose: 'reconnect', cursor: 'afterSeq' },
  errors: [
    NO_RUN,
    {
      status: 400,
      code: 'validation_failed',
      when: '`afterSeq` is not a non-negative integer',
    },
  ],
})
