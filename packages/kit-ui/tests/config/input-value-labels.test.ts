import type { JsonSchema } from '@rocketflare/kit-contracts/ai/interrupts'
import { describe, expect, it } from 'vitest'
import { type InputValueLabels, summariseInput } from '../../src/components/agents/inputSummary'

const schema = {
  type: 'object',
  properties: {
    target: { type: 'string', enum: ['executive_summary', 'scope'] },
    note: { type: 'string' },
  },
  required: ['target'],
} as unknown as JsonSchema

const labels: InputValueLabels = {
  target: { executive_summary: 'Executive summary' },
  note: { hello: 'Greeting' },
}

const textOf = (input: Record<string, unknown>, valueLabels?: InputValueLabels) => {
  const summary = summariseInput(input, schema, valueLabels)
  if (summary.kind !== 'fields') throw new Error(`expected fields, got ${summary.kind}`)
  return Object.fromEntries(summary.values.map(v => [v.name, v.text]))
}

describe('summariseInput(input, schema, valueLabels)', () => {
  it('shows an enum value the page has words for in those words', () => {
    expect(textOf({ target: 'executive_summary' }, labels).target).toBe('Executive summary')
  })

  it('shows the value as is without labels, or when the page has no words for it', () => {
    expect(textOf({ target: 'executive_summary' }).target).toBe('executive_summary')
    expect(textOf({ target: 'scope' }, labels).target).toBe('scope')
  })

  it('maps only an enum field, so free text that happens to match a key is shown verbatim', () => {
    expect(textOf({ target: 'scope', note: 'hello' }, labels).note).toBe('hello')
  })

  it('reads no inherited key as a label', () => {
    const inherited = { target: Object.create({ scope: 'Inherited' }) as Record<string, string> }
    expect(textOf({ target: 'scope' }, inherited).target).toBe('scope')
  })
})
