/**
 * The eval export's conformance suite (`route:evals`, `@rocketflare/kit-contracts/routes/evals`).
 *
 * - E1 PROMISED: `exportEvalCaseRoute` answers an admin a run as a draft case, which parses.
 * - E2 PROMISED: an id the organisation has no message with, or no run with, is the matching
 *   declared 404 (`message_not_found`, `agent_run_not_found`).
 * - E3 PROMISED: a plain member is refused with its declared 403.
 * - E4 PROMISED: it refuses a request with no credentials.
 */
import { startAgentRunRoute } from '@rocketflare/kit-contracts/routes/agents'
import { exportEvalCaseRoute } from '@rocketflare/kit-contracts/routes/evals'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
} from './host'

export const describeEvalsRoutes = conformance(
  'route:evals',
  (host: RouteHost) => `route:evals over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('E1 evals.export: a run as a draft case parses', async () => {
      const { owner } = await org()
      const { key, input } = host.agents.exclusive
      const started = await callAs(host, startAgentRunRoute, owner, {
        body: { agentKey: key, input },
      })
      const run = (await expectAnswer(host, startAgentRunRoute, started)) as { id: string }
      const res = await callAs(host, exportEvalCaseRoute, owner, { query: { runId: run.id } })
      await expectAnswer(host, exportEvalCaseRoute, res)
    })

    it('E2 evals.export: an unknown message or run is its 404', async () => {
      const { owner } = await org()
      await expectRefusal(
        await callAs(host, exportEvalCaseRoute, owner, { query: { messageId: NO_SUCH_ID } }),
        declared(exportEvalCaseRoute, 404, 'message_not_found')
      )
      await expectRefusal(
        await callAs(host, exportEvalCaseRoute, owner, { query: { runId: NO_SUCH_ID } }),
        declared(exportEvalCaseRoute, 404, 'agent_run_not_found')
      )
    })

    it('E3 evals.export: a member is refused, 403', async () => {
      const res = await callAs(host, exportEvalCaseRoute, (await org()).member, {
        query: { runId: NO_SUCH_ID },
      })
      await expectRefusal(res, declared(exportEvalCaseRoute, 403))
    })

    itRequiresSignIn(host, exportEvalCaseRoute, () => ({ query: { runId: NO_SUCH_ID } }))
  },
  { unit: KIT_UNIT_IDS.agents }
)
