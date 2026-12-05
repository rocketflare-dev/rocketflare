/**
 * The pure helpers behind the run pages' fields: the input summary a run shows, the expiry tick
 * chooser of an ask with a deadline, and the JSON-Schema → form fields conversion an ask's and an
 * agent's form are built with. No database, no DOM.
 */
import type { JsonSchema } from '@rocketflare/kit-contracts/ai/interrupts'
import { describe, expect, it } from 'vitest'
import {
  fieldsFromJsonSchema,
  initialValuesFor,
  submittableValues,
} from '../../src/components/agents/fields/internal/schemaFields'
import { INPUT_VALUE_PREVIEW_CHARS, summariseInput } from '../../src/components/agents/inputSummary'
import { expiryState } from '../../src/components/agents/interrupts/expiry'

describe('expiryState', () => {
  const now = new Date('2025-06-01T00:00:00Z')
  const inMs = (ms: number) => new Date(now.getTime() + ms)

  it('has no state without a deadline', () => {
    expect(expiryState(null, now)).toBeNull()
  })

  it('chooses a tick rate from the distance — and none beyond a day', () => {
    // A seven-day park ticking every second would re-render the panel ~600,000 times.
    expect(expiryState(inMs(7 * 86_400_000), now)?.tickMs).toBeNull()
    expect(expiryState(inMs(2 * 3_600_000), now)?.tickMs).toBe(60_000)
    expect(expiryState(inMs(30_000), now)?.tickMs).toBe(1_000)
    expect(expiryState(inMs(-1), now)?.tickMs).toBeNull()
  })

  it('says how long is left, and that it is urgent under an hour', () => {
    expect(expiryState(inMs(7 * 86_400_000), now)?.label).toBe('expires in 7 days')
    expect(expiryState(inMs(4 * 60_000), now)?.label).toBe('expires in 4 minutes')
    expect(expiryState(inMs(4 * 60_000), now)?.urgent).toBe(true)
    expect(expiryState(inMs(2 * 86_400_000), now)?.urgent).toBe(false)
    expect(expiryState(inMs(-1000), now)).toMatchObject({ expired: true, label: 'expired' })
  })
})

describe('fieldsFromJsonSchema', () => {
  const object = (properties: Record<string, unknown>, required: string[] = []): JsonSchema => ({
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  })

  it('maps the five field types', () => {
    const fields = fieldsFromJsonSchema(
      object(
        {
          topic: { type: 'string', title: 'Topic', maxLength: 100 },
          notes: { type: 'string', description: 'Long' },
          count: { type: 'integer', minimum: 1, maximum: 9 },
          urgent: { type: 'boolean' },
          style: { type: 'string', enum: ['bullets', 'paragraph'], default: 'bullets' },
        },
        ['topic']
      )
    )
    expect(fields?.map(f => [f.name, f.type])).toEqual([
      ['topic', 'text'],
      ['notes', 'textarea'],
      ['count', 'number'],
      ['urgent', 'boolean'],
      ['style', 'select'],
    ])
    expect(fields?.[0].required).toBe(true)
    // A declared `title` wins; without one the property name is made presentable, because
    // `z.toJSONSchema` emits no title and `topic` is not a label anybody wrote.
    expect(fields?.map(f => f.label)).toEqual(['Topic', 'Notes', 'Count', 'Urgent', 'Style'])
    expect(fields?.[2]).toMatchObject({ min: 1, max: 9 })
    expect(fields?.[4].options?.map(o => o.value)).toEqual(['bullets', 'paragraph'])
  })

  it('refuses the WHOLE schema — never one field — for anything outside the closed set', () => {
    // A form that silently drops a field the agent requires is worse than a JSON box, and the
    // failure is invisible until the run 400s.
    const cases: JsonSchema[] = [
      object({ ok: { type: 'string' }, nested: { type: 'object', properties: {} } }),
      object({ ok: { type: 'string' }, list: { type: 'array', items: { type: 'string' } } }),
      object({ ok: { type: 'string' }, ref: { $ref: '#/$defs/Thing' } }),
      object({ ok: { type: 'string' }, either: { anyOf: [{ type: 'string' }] } }),
      object({ ok: { type: 'string' }, mixed: { enum: ['a', 3] } }),
      { type: 'array', items: { type: 'string' } },
    ]
    for (const schema of cases) expect(fieldsFromJsonSchema(schema)).toBeNull()
    expect(fieldsFromJsonSchema(null)).toBeNull()
  })

  it('seeds a draft and drops empty optional values on submit', () => {
    const fields = fieldsFromJsonSchema(
      object({
        topic: { type: 'string' },
        count: { type: 'integer' },
        urgent: { type: 'boolean', default: true },
      })
    )
    if (!fields) throw new Error('expected fields')
    expect(initialValuesFor(fields)).toEqual({ topic: '', count: '', urgent: true })
    // `formValuesSchemaFor` builds a `.strict()` object: an empty string where a number belongs is
    // a 400, so the empty optional is dropped rather than sent.
    expect(submittableValues(fields, { topic: '', count: '3', urgent: true })).toEqual({
      count: 3,
      urgent: true,
    })
  })
})

describe('summariseInput', () => {
  const schema: JsonSchema = {
    type: 'object',
    properties: {
      question: { type: 'string', title: 'Question' },
      index: { type: 'boolean', title: 'Index the result' },
    },
    required: ['question'],
  }

  it('labels the values from the agent’s own schema', () => {
    const summary = summariseInput({ question: 'Why?', index: true }, schema)
    expect(summary).toEqual({
      kind: 'fields',
      values: [
        { name: 'question', label: 'Question', text: 'Why?', long: false },
        { name: 'index', label: 'Index the result', text: 'Yes', long: false },
      ],
    })
  })

  it('flags a long value for the expand control rather than clipping it silently', () => {
    const long = 'x'.repeat(INPUT_VALUE_PREVIEW_CHARS + 1)
    const summary = summariseInput({ question: long, index: false }, schema)
    expect(summary.kind === 'fields' && summary.values[0]).toMatchObject({ long: true, text: long })
    expect(summary.kind === 'fields' && summary.values[1].text).toBe('No')
  })

  it('falls back to the JSON WHOLE — never per field — and says so in one shape', () => {
    const input = { question: 'Why?', index: false }
    // No schema at all, and a schema outside the closed set: both are "we cannot label this".
    expect(summariseInput(input, null)).toEqual({
      kind: 'json',
      text: JSON.stringify(input, null, 2),
    })
    expect(
      summariseInput(input, { type: 'object', properties: { question: { $ref: '#/$defs/Q' } } })
    ).toMatchObject({ kind: 'json' })
    // A key the schema never declared: labelling the rest would HIDE it, which is the worse answer.
    expect(summariseInput({ ...input, secret: 1 }, schema)).toMatchObject({ kind: 'json' })
    // Not an object at all.
    expect(summariseInput('just a string', schema)).toMatchObject({ kind: 'json' })
  })

  it('renders nothing for an input that carries nothing', () => {
    expect(summariseInput(null, schema)).toEqual({ kind: 'empty' })
    expect(summariseInput({}, schema)).toEqual({ kind: 'empty' })
  })
})
