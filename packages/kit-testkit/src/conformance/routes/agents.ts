/**
 * The agents routes' conformance suite (`route:agents`, `@rocketflare/kit-contracts/routes/agents` and
 * `…/agents-stream`). Every schema embedding an agent key is the app's (`host.contracts`), so an
 * answer naming an agent no unit declares fails here as it would in a client.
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
 * - G9 PROMISED: `startAgentRunRoute` answers its declared 503 when the app has no run engine.
 * - G10 PROMISED: `getAgentRunRoute` and `getAgentRunRowRoute` answer a run (with its events, and
 *   the bare row), each parsing; a run nobody can see is their declared 404.
 * - G11 PROMISED: `cancelAgentRunRoute` answers the run, which parses; an unknown run is its 404.
 * - G12 PROMISED: `resolveInterruptRoute` answers a pending ask with the ask, which parses; the
 *   same ask again is its declared 409 `interrupt_not_pending`; an answer that fits no ask is its
 *   400.
 * - G13 PROMISED: `steerAgentRunRoute` answers 201 with the note's event, which parses.
 * - G14 PROMISED: `agentStatsRoute` and `listInterruptsRoute` (the caller's own asks) parse.
 * - G15 PROMISED: `setAutonomyLimitRoute` answers an admin the limit, which parses, and
 *   `removeAutonomyLimitRoute` 204; a member is refused both with their declared 403.
 * - G16 PROMISED: `agentRunAguiRoute` answers the run projected into AG-UI, which parses; an
 *   unknown run is its 404.
 * - G17 PROMISED: `agentRunAguiStreamRoute` answers a settled run as `text/event-stream`, every
 *   frame one `data:` event that parses, the last a terminal one the contract names; an unknown
 *   run is its declared 404 and a cursor that is not a non-negative integer its 400, both before
 *   the first frame.
 * - G18 PROMISED: G10 to G17's routes refuse a request with no credentials.
 */
import {
  agentInventoryRoute,
  agentRunTimelineRoute,
  agentStatsRoute,
  cancelAgentRunRoute,
  exportAuditRoute,
  getAgentRunRoute,
  getAgentRunRowRoute,
  listAgentRunsRoute,
  listAgentsRoute,
  listInterruptsRoute,
  removeAutonomyLimitRoute,
  resolveInterruptRoute,
  setAutonomyLimitRoute,
  startAgentRunBatchRoute,
  startAgentRunRoute,
  steerAgentRunRoute,
} from '@rocketflare/kit-contracts/routes/agents'
import {
  agentRunAguiRoute,
  agentRunAguiStreamRoute,
} from '@rocketflare/kit-contracts/routes/agents-stream'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  expectStream,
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
    /** A run of the batchable agent, started then cancelled: settled, so its stream ends. */
    const settled = once(async () => {
      const { owner } = await org()
      const { key, input } = host.agents.batchable
      const started = (await expectAnswer(
        host,
        startAgentRunRoute,
        await callAs(host, startAgentRunRoute, owner, { body: { agentKey: key, input } })
      )) as { id: string }
      const res = await callAs(host, cancelAgentRunRoute, owner, { params: { id: started.id } })
      return { id: started.id, res }
    })
    const unknown = { params: { id: NO_SUCH_ID } }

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

    it('G9 agents.runs.start: no run engine is 503 agent_runs_not_configured', async () => {
      const { key, input } = host.agents.batchable
      await expectRefusal(
        await callAs(
          host,
          startAgentRunRoute,
          (await org()).owner,
          { body: { agentKey: key, input } },
          { without: 'runs' }
        ),
        declared(startAgentRunRoute, 503, 'agent_runs_not_configured')
      )
    })

    for (const route of [getAgentRunRoute, getAgentRunRowRoute]) {
      it(`G10 ${route.id}: a run parses; an unknown one is 404`, async () => {
        const { owner } = await org()
        const { run: started } = await run()
        const query = route === getAgentRunRowRoute ? { events: '0' } : undefined
        await expectAnswer(
          host,
          route,
          await callAs(host, route, owner, { params: { id: started.id }, query })
        )
        await expectRefusal(
          await callAs(host, route, owner, { ...unknown, query }),
          declared(route, 404)
        )
      })
    }

    it('G11 agents.runs.cancel: the run parses; an unknown one is 404', async () => {
      const { owner } = await org()
      await expectAnswer(host, cancelAgentRunRoute, (await settled()).res)
      await expectRefusal(
        await callAs(host, cancelAgentRunRoute, owner, unknown),
        declared(cancelAgentRunRoute, 404)
      )
    })

    it('G12 agents.runs.interrupts.resolve: once; again 409; a bad answer 400', async () => {
      const o = await org()
      const { runId, interruptId } = await host.seed.pendingAsk(o)
      const params = { id: runId, interruptId }
      const answer = (status: string) =>
        callAs(host, resolveInterruptRoute, o.owner, { params, body: { status } })
      await expectRefusal(await answer('maybe'), declared(resolveInterruptRoute, 400))
      await expectAnswer(host, resolveInterruptRoute, await answer('resolved'))
      await expectRefusal(
        await answer('resolved'),
        declared(resolveInterruptRoute, 409, 'interrupt_not_pending')
      )
    })

    it('G13 agents.runs.steering: 201 with the note’s event', async () => {
      const { owner } = await org()
      const { run: started } = await run()
      await expectAnswer(
        host,
        steerAgentRunRoute,
        await callAs(host, steerAgentRunRoute, owner, {
          params: { id: started.id },
          body: { text: 'Keep it short.' },
        })
      )
    })

    it('G14 agents.stats and agents.interrupts.list: both parse', async () => {
      const { owner } = await org()
      await run()
      await expectAnswer(
        host,
        agentStatsRoute,
        await callAs(host, agentStatsRoute, owner, { query: { days: 7 } })
      )
      await expectAnswer(
        host,
        listInterruptsRoute,
        await callAs(host, listInterruptsRoute, owner, {
          query: { status: 'pending', mine: true, pageSize: 1 },
        })
      )
    })

    it('G15 agents.autonomy: an admin sets and removes a limit; a member is 403', async () => {
      const { owner, member } = await org()
      const params = { scope: 'agent', key: host.agents.exclusive.key }
      const body = { maxAutonomy: 'approve' }
      await expectRefusal(
        await callAs(host, setAutonomyLimitRoute, member, { params, body }),
        declared(setAutonomyLimitRoute, 403)
      )
      await expectAnswer(
        host,
        setAutonomyLimitRoute,
        await callAs(host, setAutonomyLimitRoute, owner, { params, body })
      )
      await expectRefusal(
        await callAs(host, removeAutonomyLimitRoute, member, { params }),
        declared(removeAutonomyLimitRoute, 403)
      )
      await expectAnswer(
        host,
        removeAutonomyLimitRoute,
        await callAs(host, removeAutonomyLimitRoute, owner, { params })
      )
    })

    it('G16 agents.runs.agui: the projection parses; an unknown run is 404', async () => {
      const { owner } = await org()
      const { run: started } = await run()
      await expectAnswer(
        host,
        agentRunAguiRoute,
        await callAs(host, agentRunAguiRoute, owner, { params: { id: started.id } })
      )
      await expectRefusal(
        await callAs(host, agentRunAguiRoute, owner, unknown),
        declared(agentRunAguiRoute, 404)
      )
    })

    it('G17 agents.runs.agui.stream: a settled run’s frames parse, ending on a terminal', async () => {
      const { owner } = await org()
      const { id } = await settled()
      const events = await expectStream(
        host,
        agentRunAguiStreamRoute,
        await callAs(host, agentRunAguiStreamRoute, owner, {
          params: { id },
          query: { afterSeq: 0 },
        })
      )
      expect(events.length).toBeGreaterThan(0)
    })

    it('G17b agents.runs.agui.stream: unknown run 404, bad cursor 400, before a frame', async () => {
      const { owner } = await org()
      const { id } = await settled()
      await expectRefusal(
        await callAs(host, agentRunAguiStreamRoute, owner, unknown),
        declared(agentRunAguiStreamRoute, 404)
      )
      await expectRefusal(
        await callAs(host, agentRunAguiStreamRoute, owner, {
          params: { id },
          query: { afterSeq: -1 },
        }),
        declared(agentRunAguiStreamRoute, 400)
      )
    })

    for (const route of [
      listAgentsRoute,
      agentInventoryRoute,
      startAgentRunRoute,
      startAgentRunBatchRoute,
      listAgentRunsRoute,
      exportAuditRoute,
      agentStatsRoute,
      listInterruptsRoute,
    ]) {
      itRequiresSignIn(host, route)
    }
    for (const route of [
      agentRunTimelineRoute,
      getAgentRunRoute,
      getAgentRunRowRoute,
      cancelAgentRunRoute,
      agentRunAguiRoute,
      agentRunAguiStreamRoute,
    ]) {
      itRequiresSignIn(host, route, () => unknown)
    }
    itRequiresSignIn(host, resolveInterruptRoute, () => ({
      params: { id: NO_SUCH_ID, interruptId: NO_SUCH_ID },
      body: { status: 'resolved' },
    }))
    itRequiresSignIn(host, steerAgentRunRoute, () => ({ ...unknown, body: { text: 'x' } }))
    const limit = { params: { scope: 'agent', key: 'x' } }
    itRequiresSignIn(host, setAutonomyLimitRoute, () => ({
      ...limit,
      body: { maxAutonomy: 'approve' },
    }))
    itRequiresSignIn(host, removeAutonomyLimitRoute, () => limit)
  },
  { unit: KIT_UNIT_IDS.agents }
)
