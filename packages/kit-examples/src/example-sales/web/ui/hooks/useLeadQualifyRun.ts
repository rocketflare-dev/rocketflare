/**
 * The qualify run a lead page is watching (`?run=<id>`, set when the person pressed Qualify): the
 * kit's run read, polled while the server owes an answer and nudged on each state change of the
 * run. Once it settles the lead is read again, so its score and stage land even when the socket
 * that would have nudged it is down.
 */

import { runOwesAnswer, useAgentRun } from '@rocketflare/kit-sdk/ui-runs'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { leadKeys } from '../query-keys'

export function useLeadQualifyRun(runId: string | null) {
  const run = useAgentRun(runId ?? undefined)
  const queryClient = useQueryClient()
  const status = run.data?.status
  useEffect(() => {
    if (status && !runOwesAnswer(status)) {
      void queryClient.invalidateQueries({ queryKey: leadKeys.all })
    }
  }, [status, queryClient])
  return run
}
