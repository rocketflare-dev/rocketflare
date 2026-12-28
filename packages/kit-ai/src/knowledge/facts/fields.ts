/**
 * How a person types a key's value (`FactField`), read from the schema its type declares: the
 * "Change" form shows a date picker, a list or a name, and never has to guess.
 *
 * A key nobody declares any more (it was renamed, its plugin was removed) still has facts, and a
 * person may still put one right: its value is typed as the one it has.
 */
import {
  type EntityTypeDeclaration,
  type FactField,
  factRefType,
  factValueSchema,
  parseValueRef,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { z } from 'zod'

/** What a key has now: what an undeclared one is typed as. */
export interface HeldValue {
  key: string
  value: unknown
  valueRef: string | null
}

interface FactKey {
  schema: z.ZodType
  /** The entity type its value names. */
  refType: string | undefined
}

const isDay = (value: unknown) => z.iso.date().safeParse(value).success

function schemaLike(value: unknown): z.ZodType {
  if (typeof value === 'number') return z.number()
  if (typeof value === 'boolean') return z.boolean()
  if (Array.isArray(value)) return z.array(z.string())
  return isDay(value) ? z.iso.date() : z.string()
}

export function factKey(decl: EntityTypeDeclaration | undefined, held: HeldValue): FactKey {
  const schema = decl && factValueSchema(decl, held.key)
  if (decl && schema) return { schema, refType: factRefType(decl, held.key) }
  const refType = held.valueRef ? parseValueRef(held.valueRef)?.type : undefined
  return { schema: refType ? z.string() : schemaLike(held.value), refType }
}

interface JsonSchema {
  type?: string
  format?: string
  enum?: unknown[]
  const?: unknown
}

export function factField(decl: EntityTypeDeclaration | undefined, held: HeldValue): FactField {
  const { schema, refType } = factKey(decl, held)
  if (refType) return { input: 'entity', entityType: refType }
  const json = z.toJSONSchema(schema) as JsonSchema
  if (json.enum) return { input: 'choice', options: json.enum.map(String) }
  if (json.const !== undefined) return { input: 'choice', options: [String(json.const)] }
  if (json.type === 'boolean') return { input: 'boolean' }
  if (json.type === 'number' || json.type === 'integer') return { input: 'number' }
  if (json.format === 'date' || json.format === 'date-time') return { input: 'date' }
  return { input: 'text' }
}

/** One per key that has a fact. */
export function factFields(
  decl: EntityTypeDeclaration | undefined,
  facts: readonly HeldValue[]
): Record<string, FactField> {
  return Object.fromEntries(facts.map(f => [f.key, factField(decl, f)]))
}
