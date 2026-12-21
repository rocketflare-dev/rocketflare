/**
 * example-sales' leads tool makes one chat card (`Tool.cards`) of a lead read by id, named in the
 * domain's namespace, and none of a list or a miss; and every name it makes is one chat accepts.
 */
import { unitChatCardProblem } from '@rocketflare/kit-contracts/ai/chat'
import { EXAMPLE_SALES_ID } from '@rocketflare/kit-examples/example-sales/shared'
import { leadsTool } from '@rocketflare/kit-examples/example-sales/web/server/tools'
import type { ToolCtx } from '@rocketflare/kit-sdk/ai'
import { describe, expect, it } from 'vitest'

const tool = leadsTool({} as ToolCtx)
const lead = {
  id: '77777777-7777-4777-8777-777777777777',
  name: 'Ada',
  company: 'Acme',
  stage: 'new',
  notes: 'private notes',
}

describe('example-sales chat cards', () => {
  it('makes a card of one lead, carrying only what the card shows', () => {
    const cards = tool.cards?.(JSON.stringify({ lead }), { leadId: lead.id }) ?? []
    expect(cards).toEqual([
      {
        name: 'example-sales.lead',
        value: { id: lead.id, name: 'Ada', company: 'Acme', stage: 'new' },
      },
    ])
    for (const card of cards) expect(unitChatCardProblem(EXAMPLE_SALES_ID, card.name)).toBeNull()
  })

  it('makes none of a list or of a lead that was not found', () => {
    expect(tool.cards?.(JSON.stringify({ total: 1, leads: [lead] }), {})).toEqual([])
    expect(tool.cards?.(JSON.stringify({ lead: null, hint: 'x' }), { leadId: lead.id })).toEqual([])
  })
})
