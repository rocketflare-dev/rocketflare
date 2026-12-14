/**
 * The ids-only rule for job payloads (#389): a queue message is stored by the platform outside the
 * database's region, so it carries ids and statuses, never content. This walks every job payload
 * schema the app composes, the kit's (`CORE_JOB_VARIANTS`) and every unit's (`SharedPlugin.jobs`, a
 * domain's `jobs`), and names each field that could hold free text.
 *
 * Accepted: a uuid (or another id format), a number, a boolean, an enum or a literal, a date or a
 * datetime, a string with a `max` of at most {@link ID_STRING_MAX} (an identifier), and an array or
 * a union of those. Refused: a string with no `max` or a longer one, an `.email()` or `.url()`
 * string, `z.unknown()`, `z.any()`, `z.record()` and every other schema it cannot see into, and a
 * field named like content ({@link CONTENT_FIELD_NAMES}) whatever its type.
 *
 * One implementation serves both readers: the app's gate test (`packages/kit-testkit/checks/config/job-payloads.test.ts`)
 * and `pnpm plugin check`, through the value report of `apps/web/scripts/tool-egress.ts`. An
 * exception is a line in an allowlist, `<type>.<field>` with its reason: the kit's is
 * {@link KIT_JOB_PAYLOAD_ALLOWLIST}, which only shrinks; an app passes its own beside it.
 */
import { CORE_JOB_VARIANTS } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobVariant } from '@rocketflare/kit-contracts/registry/units'

/** The longest string a payload may carry: an identifier, never a sentence. */
export const ID_STRING_MAX = 200

/** Field names that say "content", refused whatever their schema. */
export const CONTENT_FIELD_NAMES: ReadonlySet<string> = new Set([
  'html',
  'body',
  'content',
  'text',
  'subject',
  'email',
  'message',
  'prompt',
])

/** String formats that are identifiers or times. Any other format is judged by its `max`. */
const ID_FORMATS: ReadonlySet<string> = new Set([
  'uuid',
  'guid',
  'cuid',
  'cuid2',
  'ulid',
  'nanoid',
  'xid',
  'ksuid',
  'datetime',
  'date',
  'time',
  'duration',
])

/** String formats refused outright: each carries something about a person or a place. */
const CONTENT_FORMATS: ReadonlySet<string> = new Set(['email', 'url'])

/**
 * The kit's own exceptions, `<type>.<field>` → why it is not content. Only shrinks: a new kit job
 * carries ids, and an entry here is a decision written down, never a way to quiet the check.
 */
export const KIT_JOB_PAYLOAD_ALLOWLIST: Readonly<Record<string, string>> = {
  'event.deliver.subscriber':
    "a subscriber registry id (`handler:<plugin id>:<name>`, `app:<name>`, `trigger:<agent key>:<index>`) built from three bounded names, so its bound is 300; it names code, never anyone's data",
}

/** One field that could carry content. */
export interface JobPayloadFinding {
  /** The unit that declares the job: `kit` for a core variant. */
  readonly unit: string
  readonly type: string
  /** The field's path inside the payload (`a.b`, `items[]`); `''` for the payload itself. */
  readonly field: string
  readonly reason: string
}

/** The unit list as the contracts carry it (`kit.contracts.units`): an id and its variants. */
export interface JobPayloadUnit {
  readonly id: string
  readonly jobs?: readonly JobVariant[]
}

/** The small part of zod's internals the walk reads: the def's `type` and its children. */
interface ZodLike {
  readonly _zod: { readonly def: Record<string, unknown> & { readonly type: string } }
  readonly format?: string | null
  readonly maxLength?: number | null
}

function isZod(value: unknown): value is ZodLike {
  return typeof value === 'object' && value !== null && '_zod' in value
}

function stringProblem(schema: ZodLike): string | null {
  const format = schema.format ?? (schema._zod.def.format as string | undefined) ?? null
  if (format && CONTENT_FORMATS.has(format))
    return `a \`.${format}()\` string: an address is personal data, carry the id of its row instead`
  if (format && ID_FORMATS.has(format)) return null
  const max = schema.maxLength ?? null
  if (max === null)
    return 'a string with no `max`: free text, carry the id of the row that holds it'
  if (max > ID_STRING_MAX)
    return `a string up to ${max} characters: longer than an identifier (${ID_STRING_MAX}), carry the id of the row that holds it`
  return null
}

function walk(schema: unknown, field: string, out: { field: string; reason: string }[]): void {
  const name = field.split('.').at(-1)?.replace(/\[\]$/, '') ?? ''
  if (name && CONTENT_FIELD_NAMES.has(name.toLowerCase())) {
    out.push({
      field,
      reason: `a field named \`${name}\`: content belongs in a row, not a message`,
    })
    return
  }
  if (!isZod(schema)) {
    out.push({ field, reason: 'not a zod schema the check can read' })
    return
  }
  const def = schema._zod.def
  switch (def.type) {
    case 'string': {
      const problem = stringProblem(schema)
      if (problem) out.push({ field, reason: problem })
      return
    }
    case 'number':
    case 'int':
    case 'bigint':
    case 'boolean':
    case 'enum':
    case 'literal':
    case 'date':
    case 'null':
    case 'undefined':
    case 'nan':
      return
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'nonoptional':
    case 'readonly':
    case 'catch':
      walk(def.innerType, field, out)
      return
    case 'pipe':
      walk(def.in, field, out)
      return
    case 'array':
      walk(def.element, `${field}[]`, out)
      return
    case 'object': {
      const shape = (def.shape ?? {}) as Record<string, unknown>
      for (const [key, child] of Object.entries(shape))
        walk(child, field ? `${field}.${key}` : key, out)
      return
    }
    case 'union':
      for (const option of (def.options ?? []) as unknown[]) walk(option, field, out)
      return
    default:
      out.push({
        field,
        reason: `a \`z.${def.type}()\` schema: the check cannot see what it holds, so it may hold anything`,
      })
  }
}

/** The fields of one payload schema that could carry content, by path. */
export function payloadFindings(payload: unknown): { field: string; reason: string }[] {
  const out: { field: string; reason: string }[] = []
  walk(payload, '', out)
  return out
}

function variantParts(variant: JobVariant): { type: string; payload: unknown } {
  const shape = variant.shape as Record<string, unknown>
  const type = (shape.type as { value?: unknown } | undefined)?.value
  return { type: typeof type === 'string' ? type : '(unnamed)', payload: shape.payload }
}

/**
 * Every finding over the kit's variants and the units', less those an allowlist names
 * (`<type>.<field>`). `allowlist` defaults to the kit's; an app passing its own spreads the kit's
 * into it.
 */
export function jobPayloadFindings(
  units: readonly JobPayloadUnit[],
  allowlist: Readonly<Record<string, string>> = KIT_JOB_PAYLOAD_ALLOWLIST
): JobPayloadFinding[] {
  const declared: { unit: string; variant: JobVariant }[] = [
    ...CORE_JOB_VARIANTS.map(variant => ({
      unit: 'kit',
      variant: variant as unknown as JobVariant,
    })),
    ...units.flatMap(unit => (unit.jobs ?? []).map(variant => ({ unit: unit.id, variant }))),
  ]
  const out: JobPayloadFinding[] = []
  for (const { unit, variant } of declared) {
    const { type, payload } = variantParts(variant)
    for (const finding of payloadFindings(payload)) {
      if (Object.hasOwn(allowlist, `${type}.${finding.field}`)) continue
      out.push({ unit, type, ...finding })
    }
  }
  return out
}

/** Allowlist lines that excuse nothing any more: an allowlist only shrinks, so each must go. */
export function staleAllowlistEntries(
  units: readonly JobPayloadUnit[],
  allowlist: Readonly<Record<string, string>> = KIT_JOB_PAYLOAD_ALLOWLIST
): string[] {
  const raw = new Set(jobPayloadFindings(units, {}).map(f => `${f.type}.${f.field}`))
  return Object.keys(allowlist).filter(key => !raw.has(key))
}
