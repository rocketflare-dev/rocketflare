/**
 * A run page's live cadence: the run stream's cursor drives a re-read of the run row.
 */
import type { AgentRunWithEvents } from '@rocketflare/shared/kit/agents'
import { useEffect, useRef } from 'react'
import { useAgentRun } from '@/ui/hooks/useAgents'
import { streamEnabled, useRunStream } from '@/ui/hooks/useRunStream'

/**
 * The stream as a CADENCE upgrade over the poll, and nothing else.
 *
 * `useRunStream` owns `['agent-run-agui', id]` and never touches the run row — that rule is phase
 * 6's and it stays. Here we read only its cursor: when the server has written a `seq` this page has
 * not rendered, re-read the run. That keeps ONE representation of the log (the durable rows) rather
 * than a second, lossy one reconstructed from AG-UI, and an idle run makes no requests at all where
 * the poll made twenty a minute.
 *
 * The re-read is bursty by nature, which is why the SERVER holds the other half of the bargain:
 * `GET /runs/:id` hands `reconcileRun` the newest event's timestamp, so a run that is actively
 * writing rows costs no Workflow subrequest to re-read. Coalescing here is one fetch in flight at a
 * time and nothing more — a debounce would spend exactly the latency phase 6 was built to buy.
 *
 * Deleting this hook leaves `useAgentRun`'s own `refetchInterval`, which is a working page.
 */
export function useLiveRun(run: AgentRunWithEvents): boolean {
  const stream = useRunStream(run.id, { enabled: streamEnabled(run.status) })
  const seenSeq = run.events.at(-1)?.seq ?? 0
  const refetch = useAgentRun(run.id).refetch
  const inFlight = useRef(false)

  useEffect(() => {
    if (stream.lastSeq <= seenSeq || inFlight.current) return
    inFlight.current = true
    void refetch().finally(() => {
      inFlight.current = false
    })
  }, [stream.lastSeq, seenSeq, refetch])

  return stream.connected
}
