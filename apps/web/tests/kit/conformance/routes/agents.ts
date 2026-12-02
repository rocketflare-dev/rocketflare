/**
 * The agents routes' conformance suite (`route:agents`, `@rocketflare/shared/routes/agents`).
 * Every schema embedding an agent key is the app's (`host.contracts`), so an answer naming an agent
 * no unit declares fails here as it would in a client.
 *
 * - G1 PROMISED: `listAgentsRoute` answers a member the agents, which parse.
 * - G2 PROMISED: `agentInventoryRoute` answers an admin the inventory; a member gets its 403.
 * - G3 PROMISED: `startAgentRunRoute` answers 202 with the run to poll.
 * - G4 PROMISED: `startAgentRunBatchRoute` answers 202 for a batchable agent, and refuses an
 *   exclusive one with its declared 400.
 * - G5 PROMISED: `listAgentRunsRoute` answers a page of runs, filters included, which parses.
 * - G6 PROMISED: `agentRunTimelineRoute` answers a run's timeline, and a run nobody can see with
 *   its declared 404.
 * - G7 PROMISED: `exportAuditRoute` answers an admin NDJSON, every line parsing; a member gets its
 *   403.
 * - G8 PROMISED: every one of them refuses a request with no credentials.
 */
import {
  agentInventoryRoute,
  agentRunTimelineRoute,
  exportAuditRoute,
  listAgentRunsRoute,
  listAgentsRoute,
  startAgentRunBatchRoute,
  startAgentRunRoute,
} from '@rocketflare/shared/routes/agents'
import { expect, it } from 'vitest'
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

export const describeAgentsRoutes = conformance(
  'route:agents',
  (host: RouteHost) => `route:agents over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const run = once(async () => {
      const { key, input } = host.agents.exclusive
      const res = await callAs(host, startAgentRunRoute, (await org()).owner, {
        body: { agentKey: key, input },
      })
      return { res, run: (await expectAnswer(host, startAgentRunRoute, res)) as { id: string } }
    })

    it('G1 agents.list: the agents parse', async () => {
      const res = await callAs(host, listAgentsRoute, (await org()).member)
      await expectAnswer(host, listAgentsRoute, res)
    })

    it('G2 agents.inventory: an admin reads it, a member is refused 403', async () => {
      const { owner, member } = await org()
      await expectAnswer(host, agentInventoryRoute, await callAs(host, agentInventoryRoute, owner))
      await expectRefusal(
        await callAs(host, agentInventoryRoute, member),
        declared(agentInventoryRoute, 403)
      )
    })

    it('G3 agents.runs.start: 202 with the run to poll', async () => {
      const { run: started } = await run()
      expect(started.id).toBeTruthy()
    })

    it('G4 agents.runs.batch: 202 for a batchable agent, 400 for an exclusive one', async () => {
      const { owner } = await org()
      const { key, input } = host.agents.batchable
      const res = await callAs(host, startAgentRunBatchRoute, owner, {
        body: { agentKey: key, inputs: [input, input] },
      })
      await expectAnswer(host, startAgentRunBatchRoute, res)
      const exclusive = host.agents.exclusive
      await expectRefusal(
        await callAs(host, startAgentRunBatchRoute, owner, {
          body: { agentKey: exclusive.key, inputs: [exclusive.input] },
        }),
        declared(startAgentRunBatchRoute, 400)
      )
    })

    it('G5 agents.runs.list: a filtered page of runs parses', async () => {
      await run()
      const res = await callAs(host, listAgentRunsRoute, (await org()).owner, {
        query: { agentKey: host.agents.exclusive.key, page: 1, pageSize: 10 },
      })
      const page = (await expectAnswer(host, listAgentRunsRoute, res)) as { items: unknown[] }
      expect(page.items.length).toBeGreaterThan(0)
    })

    it('G6 agents.runs.timeline: a run’s timeline parses; an unknown run is 404', async () => {
      const { owner } = await org()
      const { run: started } = await run()
      const res = await callAs(host, agentRunTimelineRoute, owner, { params: { id: started.id } })
      await expectAnswer(host, agentRunTimelineRoute, res)
      await expectRefusal(
        await callAs(host, agentRunTimelineRoute, owner, { params: { id: NO_SUCH_ID } }),
        declared(agentRunTimelineRoute, 404)
      )
    })

    it('G7 agents.audit.export: every NDJSON line parses; a member is refused 403', async () => {
      const { owner, member } = await org()
      await run()
      const lines = (await expectAnswer(
        host,
        exportAuditRoute,
        await callAs(host, exportAuditRoute, owner, { query: { limit: 10 } })
      )) as unknown[]
      expect(lines.at(-1)).toMatchObject({ end: true })
      await expectRefusal(
        await callAs(host, exportAuditRoute, member),
        declared(exportAuditRoute, 403)
      )
    })

    for (const route of [
      listAgentsRoute,
      agentInventoryRoute,
      startAgentRunRoute,
      startAgentRunBatchRoute,
      listAgentRunsRoute,
      exportAuditRoute,
    ]) {
      itRequiresSignIn(host, route)
    }
    itRequiresSignIn(host, agentRunTimelineRoute, () => ({ params: { id: NO_SUCH_ID } }))
  }
)
