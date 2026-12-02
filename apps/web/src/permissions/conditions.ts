/**
 * Conditions on the role matrix, as DATA: who is asking (the {@link Actor}), the conditions a cell
 * may carry, how they are resolved against the actor when an ability is compiled, and how the
 * resolved rules become a query (the interpreter a list's `WHERE` is derived from).
 *
 * A condition is written over the fields a subject declares (`SUBJECT_FIELDS`,
 * `@rocketflare/shared/kit/subjects`) with a small closed set of forms — a value, `actorRef('userId')`,
 * `$eq`, `$ne`, `$in`, `$nin` — so every condition the matrix check accepts is one the interpreter
 * can translate. Anything else is refused at startup (`checkMatrix`), never at query time.
 *
 * Pure: no logger, no database, no drizzle. The SQL half (`api/services/rules-sql.ts`) hands
 * {@link conditionToQuery} an emitter; the matrix check hands it one that only proves translation.
 */
import { rulesToAST } from '@casl/ability/extra'
import type { Actions, AppAbility, Role } from '@rocketflare/shared/kit/permissions'
import {
  type ShapedSubjectType,
  SUBJECT_FIELDS,
  type SubjectShapes,
} from '@rocketflare/shared/kit/subjects'

// ---- The actor -----------------------------------------------------------------------------------

/** How the person reached the app: the credential the ability was built for. */
export type ActorKind = 'session' | 'apiKey' | 'mcp' | 'runRequester' | 'callback'

/**
 * WHO IS ASKING: the person an ability is compiled for, as conditions see them. One small named
 * type, so every surface (a session, an API key, an MCP token, an agent run's requester, a
 * plugin's `memberCan`) states the same facts. A condition may name only `userId` today
 * ({@link ActorRef}); `tenantId` is never one — tenant isolation is the query's predicate.
 */
export interface Actor {
  readonly kind: ActorKind
  readonly userId: string
  /** The tenant the ability is for; null for a session with none selected. */
  readonly tenantId: string | null
  /** The membership role in that tenant (null: none — a global admin visiting, or no tenant). */
  readonly role: Role | null
  /** The person's groups in that tenant. */
  readonly groupIds: readonly string[]
}

/** The actor facts a condition may refer to. */
export const ACTOR_FIELDS = ['userId'] as const
export type ActorField = (typeof ACTOR_FIELDS)[number]

/** A reference to the asking person, resolved when the ability is compiled: `{ $actor: 'userId' }`. */
export interface ActorRef {
  readonly $actor: ActorField
}

/** `{ $actor: field }`: in a condition, the asking person's value of `field`. */
export const actorRef = (field: ActorField): ActorRef => Object.freeze({ $actor: field })

// ---- Conditions as data ----------------------------------------------------------------------------

type Scalar = string | null
type Operand = Scalar | ActorRef

/** One field's test: equal to a value (or the actor's), or one of the four operators. */
export type ConditionValue =
  | Operand
  | { readonly $eq: Operand }
  | { readonly $ne: Operand }
  | { readonly $in: readonly Operand[] }
  | { readonly $nin: readonly Operand[] }

/** A cell rule's condition: a test per declared field of the subject, all of which must hold. */
export type CellCondition<S extends ShapedSubjectType = ShapedSubjectType> = {
  readonly [F in keyof SubjectShapes[S]]?: ConditionValue
}

const OPERATORS = ['$eq', '$ne', '$in', '$nin'] as const

const isActorRef = (v: unknown): v is ActorRef =>
  typeof v === 'object' && v !== null && Object.keys(v).length === 1 && '$actor' in v

/** Why a condition is refused (empty when it is well-formed), naming the cell. */
export function conditionProblems(subject: string, condition: unknown, where: string): string[] {
  const out: string[] = []
  const declared = (SUBJECT_FIELDS as Readonly<Record<string, readonly string[]>>)[subject]
  if (!declared) {
    return [
      `${where}: ${subject} declares no condition fields, so no condition may be written on it`,
    ]
  }
  if (typeof condition !== 'object' || condition === null || Array.isArray(condition)) {
    return [`${where}: a condition is an object of field tests`]
  }
  const entries = Object.entries(condition)
  if (entries.length === 0) out.push(`${where}: an empty condition (write the rule without one)`)
  const operand = (v: unknown, field: string) => {
    if (v === null || typeof v === 'string') return
    if (isActorRef(v)) {
      if (!(ACTOR_FIELDS as readonly string[]).includes(String(v.$actor))) {
        out.push(
          `${where}: ${field} refers to actor.${String(v.$actor)}, which is not an actor field`
        )
      }
      return
    }
    out.push(
      `${where}: ${field} compares with ${JSON.stringify(v)}, not a string, null or the actor`
    )
  }
  for (const [field, test] of entries) {
    if (!declared.includes(field)) {
      out.push(
        `${where}: "${field}" is not a field ${subject} declares (it declares ${declared.join(', ')})`
      )
      continue
    }
    if (test === null || typeof test === 'string' || isActorRef(test)) {
      operand(test, field)
      continue
    }
    if (typeof test !== 'object' || Array.isArray(test)) {
      out.push(`${where}: ${field} has an unreadable test`)
      continue
    }
    const keys = Object.keys(test)
    const [op] = keys
    if (keys.length !== 1 || !op || !(OPERATORS as readonly string[]).includes(op)) {
      out.push(
        `${where}: ${field} uses ${keys.join(', ') || 'nothing'}; a test is one of ${OPERATORS.join(', ')}`
      )
      continue
    }
    const value = (test as Record<string, unknown>)[op]
    if (op === '$in' || op === '$nin') {
      if (!Array.isArray(value)) out.push(`${where}: ${field} ${op} takes a list`)
      else for (const v of value) operand(v, field)
    } else operand(value, field)
  }
  return out
}

/**
 * The condition with every actor reference replaced by the actor's value. With no actor, the
 * reference matches nothing (`$in: []`): a conditional rule fails CLOSED for a caller that did not
 * say who is asking.
 */
export function resolveCondition(
  condition: Readonly<Record<string, ConditionValue>>,
  actor: Actor | null | undefined
): Record<string, unknown> {
  const NOBODY = Symbol('nobody')
  const value = (v: Operand): Scalar | typeof NOBODY =>
    isActorRef(v) ? (actor ? actor[v.$actor] : NOBODY) : v
  const out: Record<string, unknown> = {}
  for (const [field, test] of Object.entries(condition)) {
    if (test === null || typeof test === 'string' || isActorRef(test)) {
      const v = value(test as Operand)
      out[field] = v === NOBODY ? { $in: [] } : v
      continue
    }
    const [op, raw] = Object.entries(test)[0] as [string, Operand | readonly Operand[]]
    if (op === '$in' || op === '$nin') {
      const list = (raw as readonly Operand[]).map(value).filter((v): v is Scalar => v !== NOBODY)
      out[field] = { [op]: list }
    } else {
      const v = value(raw as Operand)
      // `$ne` the actor with no actor: there is no "nobody" to differ from; refuse it (`$in: []`).
      out[field] = v === NOBODY ? { $in: [] } : { [op]: v }
    }
  }
  return out
}

// ---- Rules → a query ---------------------------------------------------------------------------------

/** What a query language must offer for a condition to be translated into it. */
export interface QueryEmitter<Q> {
  /** Every row. */
  all(): Q
  /** No row. */
  none(): Q
  eq(field: string, value: Scalar): Q
  /** CASL's `$ne`: a NULL differs from every string (`IS DISTINCT FROM`). */
  ne(field: string, value: Scalar): Q
  /** CASL's `$in` over scalars; a NULL in the list matches NULL. */
  in(field: string, values: readonly Scalar[]): Q
  /** CASL's `$nin`: a NULL is outside a list without NULL. */
  nin(field: string, values: readonly Scalar[]): Q
  and(parts: readonly Q[]): Q
  or(parts: readonly Q[]): Q
  not(part: Q): Q
}

/** A condition the interpreter has no translation for: thrown, never read as "every row". */
export class UntranslatableConditionError extends Error {
  constructor(detail: string) {
    super(`The role matrix holds a condition with no query translation: ${detail}`)
    this.name = 'UntranslatableConditionError'
  }
}

/** The AST `rulesToAST` returns (`@ucast/mongo2js`'s `Condition`), as far as it is read here. */
interface AstNode {
  operator: string
  field?: string
  value: unknown
}

const scalar = (v: unknown, where: string): Scalar => {
  if (v === null || typeof v === 'string') return v
  throw new UntranslatableConditionError(`${where} compares with ${JSON.stringify(v)}`)
}

/** One AST node in the emitter's language; an operator or a field it does not know throws. */
export function astToQuery<Q>(node: AstNode, emit: QueryEmitter<Q>, fields: readonly string[]): Q {
  const children = () => {
    if (!Array.isArray(node.value))
      throw new UntranslatableConditionError(`${node.operator} of no list`)
    return (node.value as AstNode[]).map(n => astToQuery(n, emit, fields))
  }
  switch (node.operator) {
    case 'and':
      return Array.isArray(node.value) && node.value.length === 0
        ? emit.all()
        : emit.and(children())
    case 'or':
      return emit.or(children())
    case 'not':
      return emit.not(astToQuery(node.value as AstNode, emit, fields))
  }
  const field = node.field
  if (!field || !fields.includes(field)) {
    throw new UntranslatableConditionError(`field "${String(field)}" has no column`)
  }
  switch (node.operator) {
    case 'eq':
      return emit.eq(field, scalar(node.value, field))
    case 'ne':
      return emit.ne(field, scalar(node.value, field))
    case 'in':
    case 'nin': {
      if (!Array.isArray(node.value)) {
        throw new UntranslatableConditionError(`${field} ${node.operator} of no list`)
      }
      const values = node.value.map(v => scalar(v, field))
      return node.operator === 'in' ? emit.in(field, values) : emit.nin(field, values)
    }
    default:
      throw new UntranslatableConditionError(`operator "${node.operator}" on ${field}`)
  }
}

/**
 * The rows `ability` lets its holder `action` on `subject`, as a query: `all()` for an
 * unconditional rule, `none()` for no rule, else the translated conditions — the same answer
 * `ability.can(action, subject(type, row))` gives row by row.
 */
export function abilityToQuery<Q>(
  ability: Pick<AppAbility, 'rulesFor' | 'rules'>,
  action: Actions,
  subject: ShapedSubjectType,
  emit: QueryEmitter<Q>
): Q {
  const ast = rulesToAST(ability as AppAbility, action, subject) as AstNode | null
  if (ast === null) return emit.none()
  return astToQuery(ast, emit, SUBJECT_FIELDS[subject] as readonly string[])
}

/** An emitter that builds text: proves a condition translates (the matrix check) and shows it. */
export const textEmitter: QueryEmitter<string> = {
  all: () => 'true',
  none: () => 'false',
  eq: (f, v) => (v === null ? `${f} is null` : `${f} = ${JSON.stringify(v)}`),
  ne: (f, v) => (v === null ? `${f} is not null` : `${f} is distinct from ${JSON.stringify(v)}`),
  in: (f, vs) => `${f} in (${vs.map(v => JSON.stringify(v)).join(', ')})`,
  nin: (f, vs) => `${f} not in (${vs.map(v => JSON.stringify(v)).join(', ')})`,
  and: ps => `(${ps.join(' and ')})`,
  or: ps => `(${ps.join(' or ')})`,
  not: p => `not ${p}`,
}
