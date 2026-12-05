/**
 * A unit tool's chat cards (`Tool.cards`): a pure mapper of the call's result, sent as
 * `CUSTOM <unit id>.<name>` after the kit's own events and kept on the tool call's record. A name
 * outside the tool's unit (another unit's, `kit.`, malformed), a value that is not JSON, a mapper
 * that throws, an input that does not parse, a tool of no unit and a failed call make no card; a
 * tool without `cards`, and a stream without the callback (a plugin's `streamChat`), emit exactly
 * what they did before.
 */
import type { KitAguiEvent } from '@rocketflare/kit-contracts/ai/agui'
import {
  type ToolCallRecord,
  unitChatCardProblem,
  unitChatCardsFromToolCalls,
} from '@rocketflare/kit-contracts/ai/chat'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { aguiToolEvents, unitChatCardsOf } from '../../src/chat/internal/agui'
import type { Tool } from '../../src/tool-loop/agent-loop'

const tool = (cards?: Tool<{ id: string }>['cards']): Tool<{ id: string }> => ({
  name: 'sales_leads',
  description: 'leads',
  schema: z.object({ id: z.string() }),
  egress: false,
  handler: async () => '{}',
  ...(cards && { cards }),
})
const call = (result = '{"lead":{"id":"l1"}}') => ({
  toolUseId: 't-1',
  name: 'sales_leads',
  input: { id: 'l1' },
  result,
})

describe('unitChatCardProblem', () => {
  it('takes a name in the unit’s namespace and refuses kit., another unit’s and a bad one', () => {
    expect(unitChatCardProblem('sales', 'sales.lead')).toBeNull()
    expect(unitChatCardProblem('sales', 'kit.document')).toMatch(/kit's own namespace/)
    expect(unitChatCardProblem('sales', 'hr.leave')).toMatch(/must start with 'sales.'/)
    expect(unitChatCardProblem('sales', 'sales.Lead!')).not.toBeNull()
  })
})

describe('unitChatCardsOf', () => {
  it('maps the result and the parsed input to the unit’s cards', () => {
    const t = tool((result, input) => [
      { name: 'sales.lead', value: { ...JSON.parse(result).lead, asked: input.id } },
    ])
    expect(unitChatCardsOf(t as Tool, 'sales', call())).toEqual({
      cards: [{ name: 'sales.lead', value: { id: 'l1', asked: 'l1' } }],
      dropped: [],
    })
  })

  it('drops a card outside the unit, a kit. card and a value that is not JSON, naming each', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const t = tool(() => [
      { name: 'hr.leave', value: 1 },
      { name: 'kit.document', value: 1 },
      { name: 'sales.cyclic', value: cyclic },
      { name: 'sales.ok', value: 2 },
    ])
    const { cards, dropped } = unitChatCardsOf(t as Tool, 'sales', call())
    expect(cards).toEqual([{ name: 'sales.ok', value: 2 }])
    expect(dropped).toHaveLength(3)
  })

  it('makes none for a mapper that throws, an input that does not parse, or a tool of no unit', () => {
    const throws = tool(() => {
      throw new Error('boom')
    })
    expect(unitChatCardsOf(throws as Tool, 'sales', call()).cards).toEqual([])
    const ok = tool(() => [{ name: 'sales.lead', value: 1 }])
    expect(unitChatCardsOf(ok as Tool, 'sales', { ...call(), input: { id: 1 } }).cards).toEqual([])
    expect(unitChatCardsOf(ok as Tool, 'core', call()).cards).toEqual([])
    expect(unitChatCardsOf(tool() as Tool, 'sales', call())).toEqual({ cards: [], dropped: [] })
  })
})

describe('aguiToolEvents with unit cards', () => {
  const run = async (
    unitCards?: Parameters<typeof aguiToolEvents>[2],
    isError = false
  ): Promise<string[]> => {
    const events: KitAguiEvent[] = []
    const t = aguiToolEvents(
      async e => {
        events.push(e)
      },
      { close: async () => {}, parentMessageId: () => 'm-1' } as never,
      unitCards
    )
    await t.onToolStart({ toolUseId: 't-1', name: 'sales_leads', input: { id: 'l1' } })
    await t.onToolEnd({ toolUseId: 't-1', name: 'sales_leads', result: '{}', isError })
    return events.map(e => (e.type === 'CUSTOM' ? `CUSTOM ${e.name}` : e.type))
  }

  it('emits each card as a CUSTOM event after the tool result, with the call’s input', async () => {
    const seen: unknown[] = []
    const types = await run(c => {
      seen.push(c.input)
      return [{ name: 'sales.lead', value: { id: 'l1' } }]
    })
    expect(types.slice(-2)).toEqual(['TOOL_CALL_RESULT', 'CUSTOM sales.lead'])
    expect(seen).toEqual([{ id: 'l1' }])
  })

  it('emits what it did before with no callback, and no card for a failed call', async () => {
    const before = await run()
    expect(before.filter(t => t.startsWith('CUSTOM'))).toEqual([])
    const failed = await run(() => [{ name: 'sales.lead', value: 1 }], true)
    expect(failed).toEqual(before)
  })
})

describe('unitChatCardsFromToolCalls', () => {
  it('reads every card a persisted turn kept, in call order', () => {
    const calls: ToolCallRecord[] = [
      { id: 'a', name: 'x', input: {}, cards: [{ name: 'sales.lead', value: 1 }] },
      { id: 'b', name: 'y', input: {} },
      { id: 'c', name: 'z', input: {}, cards: [{ name: 'sales.lead', value: 2 }] },
    ]
    expect(unitChatCardsFromToolCalls(calls).map(c => c.value)).toEqual([1, 2])
    expect(unitChatCardsFromToolCalls(null)).toEqual([])
  })
})
