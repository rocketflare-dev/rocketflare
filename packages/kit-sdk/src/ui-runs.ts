/**
 * The RUN half of the UI kit — for a unit's page that shows one agent run live, the way the kit's
 * own run page does: the run read and polled while the server owes an answer (`useAgentRun`), the
 * run stream as its cadence (`useLiveRun`), the timeline of its steps (`RunTimeline`) and its
 * status (`RunStatusBadge`).
 *
 * A module of its own, apart from `./ui-kit`, because the timeline renders model output through
 * the markdown renderer: a page that imports it carries that renderer in its chunk, and a page
 * that only needs the shared blocks must not. Like `./ui-kit`, it is for lazy PAGES only, never a
 * unit's `ui/index.ts`.
 *
 * A unit starts the run through its own door (`ctx.startAgentRun` in a route), answers the run id,
 * and the page hands that id to `useAgentRun`. Who may read the run is the kit's rule, on the kit's
 * `GET /api/agents/runs/:id`: a reader who may not see it gets the same 404 as for no run.
 */

/**
 * What a failed or cancelled run had already saved (`run.committed`), as short lines; renders
 * nothing when the run recorded nothing.
 */
export {
  RunCommitted,
  summariseCommitted,
} from '@rocketflare/kit-ui/components/agents/RunCommitted'
/** The run's status as the shared status badge, the words and tones the kit's run pages use. */
export { RunStatusBadge } from '@rocketflare/kit-ui/components/agents/RunStatusBadge'
/** A run's steps, tool calls and results as they arrive; `settled` stops what was left open. */
export { RunTimeline } from '@rocketflare/kit-ui/components/agents/timeline/RunTimeline'
/**
 * One run with its events (`GET /api/agents/runs/:id`), polled only while the server still owes
 * an answer, and refreshed by the `agent-run` nudge; `runOwesAnswer` is that decision.
 */
export { runOwesAnswer, useAgentRun } from '@rocketflare/kit-ui/hooks/useAgents'
/** The run stream as a cadence over `useAgentRun`: true while the stream is connected. */
export { useLiveRun } from '@rocketflare/kit-ui/hooks/useLiveRun'
