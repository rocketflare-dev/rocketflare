/**
 * The route contract (`@rocketflare/shared/routes/contract`): the path builder, the schemas built
 * from the app's contracts, and the hard shapes a contract has to say — two holes, a paginated list
 * with filters, a 202 with a run to poll, a server-sent stream, NDJSON, a multipart form, a
 * registry-dependent body — written as contracts here and checked by type and at run time. The
 * `expectTypeOf` lines are checked by `pnpm typecheck`.
 */
import { kitAguiEventSchema } from '@rocketflare/kit-contracts/ai/agui'
import { resolveInterruptRequestSchema } from '@rocketflare/kit-contracts/ai/interrupts'
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import { exportAuditRoute, startAgentRunRoute } from '@rocketflare/kit-contracts/routes/agents'
import { agentRunAguiStreamRoute } from '@rocketflare/kit-contracts/routes/agents-stream'
import {
  type AnyRouteContract,
  bodySchemaOf,
  defineRoute,
  type PathArgs,
  type PathParams,
  pathOf,
  pathParamNames,
  type RouteBody,
  type RouteQuery,
  type RouteResponse,
  type RouteSlice,
  responseSchemaOf,
} from '@rocketflare/kit-contracts/routes/contract'
import { listMembersRoute } from '@rocketflare/kit-contracts/routes/members'
import { getTraceRoute } from '@rocketflare/kit-contracts/routes/traces'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'

/** Two holes: answering one ask of one run (a kit-ui caller). */
const answerAskRoute = defineRoute({
  id: 'probe.asks.answer',
  method: 'POST',
  path: '/api/agents/runs/:id/interrupts/:interruptId',
  body: resolveInterruptRequestSchema,
  response: z.object({ ok: z.boolean() }),
})

/** A multipart form: `body` is the form's fields, the file travels beside them. */
const uploadFormRoute = defineRoute({
  id: 'probe.form.upload',
  method: 'POST',
  path: '/api/probe/form',
  body: z.object({ title: z.string() }),
  encoding: 'multipart',
  response: z.object({ id: z.string() }),
  status: [201],
})

describe('the path', () => {
  it('fills every hole, in any order, and encodes each value as one segment', () => {
    expect(pathParamNames(answerAskRoute.path)).toEqual(['id', 'interruptId'])
    expect(pathOf(answerAskRoute, { interruptId: 'k/1', id: 'r 1' })).toBe(
      '/api/agents/runs/r%201/interrupts/k%2F1'
    )
    expect(pathOf(listMembersRoute)).toBe('/api/members')
  })

  it('refuses a missing or empty hole rather than sending a shorter path', () => {
    expect(() => pathOf(getTraceRoute, { id: '' })).toThrow('traces.get: no value for :id')
    expect(() => pathOf(answerAskRoute, { id: 'r' } as never)).toThrow(':interruptId')
  })
})

describe('a contract built from the app’s contracts', () => {
  it('resolves its schemas with the contracts it is handed, once per contracts object', () => {
    const contracts = testHost.contracts
    const schema = responseSchemaOf(startAgentRunRoute, contracts)
    expect(schema).toBe(contracts.agents.createAgentRunResponseSchema)
    expect(bodySchemaOf(startAgentRunRoute, contracts)).toBe(
      contracts.agents.createAgentRunRequestSchema
    )
    expect(responseSchemaOf(startAgentRunRoute, contracts)).toBe(schema)
  })

  it('refuses an agent no unit of the app declares, as the app’s own schema does', () => {
    const body = bodySchemaOf(startAgentRunRoute, testHost.contracts)
    expect(body?.safeParse({ agentKey: 'nobody.declares-this', input: {} }).success).toBe(false)
  })

  it('says it needs the contracts when called without them', () => {
    expect(() => responseSchemaOf(startAgentRunRoute, undefined as never)).toThrow('pass them')
  })
})

describe('the defaults and the declared shapes', () => {
  it('a route is signed-in, JSON, 200 and promises no error unless it says', () => {
    expect(listMembersRoute).toMatchObject({
      auth: 'signed-in',
      answer: 'json',
      encoding: 'json',
      status: [200],
      errors: [],
    })
    expect(Object.isFrozen(listMembersRoute)).toBe(true)
  })

  it('a 202 names its status; a stream and a form say how they travel', () => {
    expect(startAgentRunRoute.status).toEqual([202])
    expect(exportAuditRoute.answer).toBe('ndjson')
    expect(agentRunAguiStreamRoute.answer).toBe('sse')
    expect(uploadFormRoute.encoding).toBe('multipart')
  })

  it('a stream says which events end it and what a close without one means; only a stream', () => {
    expect(agentRunAguiStreamRoute.stream).toEqual({
      terminal: ['RUN_FINISHED', 'RUN_ERROR'],
      onClose: 'reconnect',
      cursor: 'afterSeq',
    })
    expect(Object.isFrozen(agentRunAguiStreamRoute.stream?.terminal)).toBe(true)
    expect(listMembersRoute.stream).toBeNull()
    const sse = {
      id: 'probe.sse',
      method: 'GET',
      path: '/x',
      response: kitAguiEventSchema,
    } as const
    expect(() => defineRoute({ ...sse, answer: 'sse' })).toThrow(/how it ends/)
    expect(() =>
      defineRoute({ ...sse, stream: { terminal: ['RUN_FINISHED'], onClose: 'cancelled' } })
    ).toThrow(/how it ends/)
  })
})

describe('the types a route and a caller read', () => {
  it('types the holes, the query, the body, the slice and the answer', () => {
    expectTypeOf<PathParams<typeof answerAskRoute.path>>().toEqualTypeOf<{
      readonly id: string
      readonly interruptId: string
    }>()
    expectTypeOf<PathArgs<typeof listMembersRoute.path>>().toEqualTypeOf<[]>()
    expectTypeOf<RouteQuery<typeof listMembersRoute>>().toHaveProperty('pageSize')
    expectTypeOf<RouteSlice<typeof listMembersRoute>>().toEqualTypeOf<undefined>()
    expectTypeOf<RouteSlice<typeof startAgentRunRoute>>().toEqualTypeOf<
      KitContractsSlice<'agents'>
    >()
    expectTypeOf<RouteBody<typeof startAgentRunRoute>>().toHaveProperty('agentKey')
    expectTypeOf<RouteResponse<typeof startAgentRunRoute>>().toHaveProperty('deduplicated')
    expectTypeOf<RouteResponse<typeof agentRunAguiStreamRoute>>().toEqualTypeOf<
      z.output<typeof kitAguiEventSchema>
    >()
    expectTypeOf<typeof uploadFormRoute>().toExtend<AnyRouteContract>()
    expect(true).toBe(true)
  })
})
