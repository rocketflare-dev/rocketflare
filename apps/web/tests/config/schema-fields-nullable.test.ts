/**
 * A nullable field keeps the run form. zod writes `.nullable()` as `anyOf: [X, { type: 'null' }]`
 * and `.nullish()` on a primitive as `type: [X, 'null']`; the field builder refused the first (an
 * `anyOf`) and the second (a non-string `type`), so ONE nullable input sent the whole form to the
 * JSON textarea. A pair whose other member is null is not a choice between shapes: it is the
 * field, which may also be left empty — and then `null` is sent, which the schema accepts.
 *
 * The schemas come from the server's own converter (`toolInputSchema`), so this follows what an
 * agent's input actually looks like on the wire.
 */

import { toolInputSchema } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  fieldsFromJsonSchema,
  initialValuesFor,
  submittableValues,
} from '../../../../packages/kit-ui/src/components/agents/fields/schemaFields'

const input = z.object({
  topic: z.string().min(1).max(100),
  audience: z.string().max(80).nullable().describe('Who it is for'),
  limit: z.number().int().min(1).max(20).nullish(),
  tone: z.enum(['plain', 'formal']).nullable(),
  urgent: z.boolean().nullable(),
})

describe('a nullable field in an agent input', () => {
  it('keeps the form, with the inner type and the outer description', () => {
    const fields = fieldsFromJsonSchema(toolInputSchema(input))
    expect(fields).not.toBeNull()
    expect(fields?.map(f => [f.name, f.type])).toEqual([
      ['topic', 'text'],
      ['audience', 'text'],
      ['limit', 'number'],
      ['tone', 'select'],
      ['urgent', 'boolean'],
    ])
    const audience = fields?.find(f => f.name === 'audience')
    expect(audience).toMatchObject({ description: 'Who it is for', maxLength: 80 })
    // Nullable means it may be left empty: the person is not told it is required.
    expect(audience?.required).toBe(false)
    expect(fields?.find(f => f.name === 'limit')).toMatchObject({ min: 1, max: 20 })
  })

  it('sends null for an empty nullable field, and the schema accepts the result', () => {
    const fields = fieldsFromJsonSchema(toolInputSchema(input))
    if (!fields) throw new Error('expected fields')
    const draft = { ...initialValuesFor(fields), topic: 'Onboarding', tone: 'plain' }
    const values = submittableValues(fields, draft)
    expect(values).toMatchObject({ topic: 'Onboarding', audience: null, limit: null })
    expect(input.safeParse(values).success).toBe(true)
  })

  it('still refuses a real choice between shapes', () => {
    const either = z.object({ id: z.union([z.string(), z.number()]) })
    expect(fieldsFromJsonSchema(toolInputSchema(either))).toBeNull()
    expect(
      fieldsFromJsonSchema({
        type: 'object',
        properties: { a: { anyOf: [{ type: 'object', properties: {} }, { type: 'null' }] } },
      })
    ).toBeNull()
  })
})
