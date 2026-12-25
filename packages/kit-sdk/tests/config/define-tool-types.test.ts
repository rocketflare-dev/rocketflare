/** What `defineTool` takes a tool's input to be: its schema's, whatever its label function asks for. */
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { defineTool } from '../../src/ai'

const schema = z.object({ page: z.string(), locale: z.string().optional() })
const base = {
  name: 'read_page',
  description: 'Reads a page.',
  schema,
  sideEffects: false,
  readsContent: false,
  egress: false,
}

describe('defineTool', () => {
  it('reads the input from the schema when a named function words the label', () => {
    const reading = ({ page }: { page: string }) => `Reading ${page}`
    const tool = defineTool({
      ...base,
      label: reading,
      handler: async input => {
        expectTypeOf(input).toEqualTypeOf<z.output<typeof schema>>()
        return input.locale ?? 'en'
      },
    })
    expect(tool.label).toBe(reading)
  })

  it('refuses a label for another input', () => {
    const counting = ({ rows }: { rows: number }) => `Counting ${rows}`
    // @ts-expect-error the schema has no `rows`
    defineTool({ ...base, label: counting, handler: async () => 'done' })
  })
})
