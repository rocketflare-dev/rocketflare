/**
 * The tenant role matrix as DATA: per role, per core subject, a cell — the actions that role holds
 * on that subject. `kitRoles` is the kit's default; the app passes the matrix it wants as
 * `kit.roles` (`src/kit.ts`): `kitRoles` itself, or a copy with some cells replaced through
 * {@link withCells}. The app's composition hands it to kit-core's unit, so `buildAbility` reads it
 * from the unit list every caller already passes (`./abilities.ts`), and every surface — the
 * session, an API key, an MCP token, an agent run's requester, a plugin's `memberCan` — compiles
 * the same one.
 *
 * **A role is narrowed by replacing a cell, never by appending `cannot`.** CASL lets a later rule
 * undo an earlier one and a `cannot` leaves `manage` answering yes, so the compile emits no
 * inverted rule at all: a narrower cell is a cell with fewer actions.
 *
 * **What no matrix may say** ({@link checkMatrix}, run once when the composition is built, so a bad
 * matrix fails the isolate at start rather than any request): the four built-in roles exist and no
 * other key does yet; `owner` holds `manage` on `Tenant`, `TenantMember` and `Invitation`; no role
 * reaches a platform subject (`User`, `AccessRequest`, `FeatureFlag`, `all`); `support`, the
 * platform's visiting role, may lose cells but never change or gain one. The global admin is not a
 * role of the matrix: `buildAbility` grants it `manage all` in code, before and apart from it.
 *
 * **A role also has properties** ({@link RoleProperties}): `seesAllRows`, `platform`,
 * `countsAsMember`. They are what the kit's code reads where it once compared role names (the
 * row-visibility bypass, the support row's locks, Home's counts), and SQL role lists come from the
 * matrix too ({@link rolesThatCan}). The check refuses a change to a built-in role's `platform` or
 * `countsAsMember`; `seesAllRows` is the app's (support's only turned off).
 *
 * **A cell may carry conditions and field rules** (`./conditions.ts`): a member's `update`/`delete
 * Document` when they added it (`{ ownerUserId: actorRef('userId') }`), their `AgentRun`s, the roster
 * fields a role reads. A condition names only the fields its subject declares
 * (`@rocketflare/shared/kit/subjects`), in forms the list interpreter translates; the check refuses
 * anything else at startup. Every check that may meet a conditional rule passes the INSTANCE.
 *
 * Pure data and pure functions: no logger, no database.
 */
import { AbilityBuilder, createMongoAbility } from '@casl/ability'
import {
  ACTIONS,
  type Actions,
  CORE_SUBJECTS,
  type CoreSubject,
} from '@rocketflare/shared/kit/permissions'
import type { RegisteredRole } from '@rocketflare/shared/kit/registry'
import {
  type ShapedSubjectType,
  SUBJECT_FIELDS,
  TENANT_MEMBER_ALWAYS,
  TENANT_MEMBER_FIELDS,
  type TenantMemberField,
} from '@rocketflare/shared/kit/subjects'
import type { MembershipRole } from '@rocketflare/shared/tenants'
import {
  type Actor,
  abilityToQuery,
  actorRef,
  type CellCondition,
  type ConditionValue,
  conditionProblems,
  resolveCondition,
  textEmitter,
  UntranslatableConditionError,
} from './conditions'

/**
 * One rule of a cell: actions, held on every record (no `when`), on the records a condition
 * matches, or (on the roster) over the named fields only.
 */
export interface CellRule<S extends CoreSubject = CoreSubject> {
  readonly actions: readonly Actions[]
  /** Only records matching this hold the actions (`SUBJECT_FIELDS[S]`; see `./conditions.ts`). */
  readonly when?: S extends ShapedSubjectType ? CellCondition<S> : never
  /** `TenantMember` `read` only: the roster fields this role reads (`TENANT_MEMBER_ALWAYS` among them). */
  readonly fields?: S extends 'TenantMember' ? readonly TenantMemberField[] : never
}

/**
 * One role x one core subject. A list of actions held on every record (`['create', 'read']`), or
 * a list of {@link CellRule}s when some actions are conditional or field-limited. `[]` (or absent)
 * holds nothing.
 */
export type RoleCell<S extends CoreSubject = CoreSubject> =
  | readonly Actions[]
  | readonly CellRule<S>[]

/** A role's cells, by core subject. */
export type RoleCells = { readonly [S in CoreSubject]?: RoleCell<S> }

/** Which actions a condition may limit, per subject: the rest are listed by SQL that reads no rule. */
export const CONDITIONAL_ACTIONS: { readonly [S in ShapedSubjectType]: readonly Actions[] } = {
  // Every run list and read is derived from the rules (`rulesToSql`), so any action may be.
  AgentRun: ['manage', 'create', 'read', 'update', 'delete'],
  // Who may READ a document or file is its visibility, a SQL predicate the rules do not reach yet.
  Document: ['update', 'delete'],
  File: ['update', 'delete'],
}

/**
 * Named facts about a role that are not CASL rules: SQL and lifecycle code read them where the
 * kit once compared role names. The app may change `seesAllRows` (support's, on in the kit, only to off);
 * `platform` and `countsAsMember` are fixed for the built-in roles.
 */
export interface RoleProperties {
  /**
   * Row visibility does not narrow this role: it reads every document and every restricted row of
   * a unit (`accessScopeOf`'s bypass), opens every unit restricted to groups, and sees a unit's
   * `groups`-stamped runs and prompts. With an unconditional `update AgentRun` it also administers
   * every run of the units it holds (`isRunAdmin`). Off for admin is "administer without reading".
   */
  readonly seesAllRows: boolean
  /**
   * The platform's visiting role (`support`): minted only from the admin console, never assigned,
   * edited or removed in the organisation, never an AI client, never counted among the
   * organisation's admins told of an ask or a new member.
   */
  readonly platform: boolean
  /** Counted among the organisation's people (Home's team card); a platform role is not. */
  readonly countsAsMember: boolean
}

export interface RoleDefinition extends RoleProperties {
  readonly cells: RoleCells
}

/** The tenant roles and what each holds. Keyed by the app's roles; the kit's four unless it registers more. */
export interface RoleMatrix<R extends string = RegisteredRole> {
  readonly roles: Readonly<Record<R, RoleDefinition>>
}

/** The roles every matrix holds: `owner` and `support` have fixed meanings, the other two are policy. */
export const BUILT_IN_ROLES = [
  'owner',
  'admin',
  'member',
  'support',
] as const satisfies readonly MembershipRole[]

/** Subjects only the platform reaches (the global admin's `manage all`): no tenant role holds one. */
export const PLATFORM_SUBJECTS = [
  'all',
  'User',
  'AccessRequest',
  'FeatureFlag',
] as const satisfies readonly CoreSubject[]

/** What `owner` always holds, whatever the app's matrix says: the organisation, its people, its invitations. */
export const OWNER_GOVERNANCE = [
  'Tenant',
  'TenantMember',
  'Invitation',
] as const satisfies readonly CoreSubject[]

const manage: RoleCell = ['manage']
const read: RoleCell = ['read']
/** In a condition: the asking person. */
const me = actorRef('userId')

/** What an admin-level role manages; `owner`, `admin` and `support` share it. */
const adminCells: RoleCells = {
  TenantMember: manage,
  Invitation: manage,
  ApiKey: manage,
  Notification: manage,
  ActivityEvent: manage,
  File: manage,
  AiConfig: manage,
  Prompt: manage,
  Conversation: manage,
  AgentRun: manage,
  Document: manage,
  Group: manage,
  // Traces are written by the platform and only read; nobody manages one.
  Trace: read,
  // Rating answers, and reading everyone's ratings (the promotion queue).
  Feedback: ['create', 'read'],
  KnowledgeFact: manage,
}

/** Owner and admin: see every row, and are the organisation's own people. */
const ORGANISATION_ADMIN = {
  seesAllRows: true,
  platform: false,
  countsAsMember: true,
} as const satisfies RoleProperties

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner)
    Object.freeze(value)
  }
  return value
}

/**
 * The kit's default matrix. `AccessRequest`, `User` and `FeatureFlag` are platform subjects: no
 * role holds them, only the global admin's `manage all` reaches them.
 *
 * | Subject        | owner  | admin  | support | member |
 * |----------------|--------|--------|---------|--------|
 * | all            | –      | –      | access  | –      |
 * | Tenant         | manage | read   | manage  | read   |
 * | TenantMember   | manage | manage | manage  | read   |
 * | Invitation     | manage | manage | manage  | read   |
 * | ApiKey         | manage | manage | manage  | –      |
 * | Notification   | manage | manage | manage  | manage |
 * | ActivityEvent  | manage | manage | manage  | –      |
 * | File           | manage | manage | manage  | create+read; delete when they uploaded it |
 * | AiConfig       | manage | manage | manage  | read   |
 * | Prompt         | manage | manage | manage  | read   |
 * | Conversation   | manage | manage | manage  | manage (own only — the service filters by user) |
 * | AgentRun       | manage | manage | manage  | create; manage when they requested it |
 * | Document       | manage | manage | manage  | create+read; update+delete when they added it |
 * | Group          | manage | manage | manage  | read (a member's reads are their OWN groups) |
 * | Trace          | read   | read   | read    | –      (spans hold other people's prompts) |
 * | Feedback       | create+read | create+read | create+read | create (on answers they can read) |
 * | KnowledgeFact  | manage | manage | manage  | read+update (own review items — the service's check) |
 * | McpSettings    | manage | manage | –       | –      (a member's own connections are a service predicate) |
 */
export const kitRoles: RoleMatrix<MembershipRole> = deepFreeze({
  roles: {
    owner: {
      ...ORGANISATION_ADMIN,
      cells: { Tenant: manage, ...adminCells, McpSettings: manage },
    },
    // Who may connect an AI client, and what it may call, is the organisation's own decision —
    // a visiting support role neither makes nor sees it, so `McpSettings` is not in `adminCells`.
    admin: { ...ORGANISATION_ADMIN, cells: { Tenant: read, ...adminCells, McpSettings: manage } },
    // A global admin visiting from /admin: admin cells, the organisation, and every feature.
    support: {
      seesAllRows: true,
      platform: true,
      countsAsMember: false,
      cells: { all: ['access'], Tenant: manage, ...adminCells },
    },
    member: {
      seesAllRows: false,
      platform: false,
      countsAsMember: true,
      cells: {
        Tenant: read,
        TenantMember: read,
        Invitation: read,
        // No API keys and no activity feed: the services always refused both to a member, and
        // the matrix says so (`manage ApiKey`; `read ActivityEvent`, held by the three above).
        Notification: manage,
        // Anyone may upload, and delete what they uploaded; anyone else's needs `delete File`.
        File: [{ actions: ['create', 'read'] }, { actions: ['delete'], when: { ownerUserId: me } }],
        AiConfig: read,
        Prompt: read,
        // Chat is for everyone; ownership is the service's user filter.
        Conversation: manage,
        // Anyone may start a run; a member sees, answers and cancels the runs they requested
        // (an admin IN the run's unit sees every one: `services/agents/visibility.ts`).
        AgentRun: [
          { actions: ['create'] },
          { actions: ['manage'], when: { requestedByUserId: me } },
        ],
        // Anyone may ingest text and search; updating or deleting a document they added is
        // theirs, anyone else's needs `update`/`delete Document`.
        Document: [
          { actions: ['create', 'read'] },
          { actions: ['update', 'delete'], when: { ownerUserId: me } },
        ],
        Group: read,
        // Anyone may rate an answer they can read; reading the ratings is admin+.
        Feedback: ['create'],
        // Anyone may settle a review item addressed to them; anyone's is `manage` (admin+).
        KnowledgeFact: ['read', 'update'],
      },
    },
  },
})

/**
 * `matrix` with `role`'s named cells replaced — `[]` takes the subject away, a list of actions
 * replaces what the role held there — and every other cell, and every other role, as it was. How an
 * app narrows (or widens) a role in `src/kit.ts`, for example a member who reads no API keys:
 *
 *     roles: withCells(kitRoles, 'member', { ApiKey: [] })
 */
export function withCells<R extends string>(
  matrix: RoleMatrix<R>,
  role: R,
  cells: RoleCells
): RoleMatrix<R> {
  const current = matrix.roles[role]
  if (!current) throw new RoleMatrixInvariantError([`role "${role}" is not in the matrix`])
  return deepFreeze({
    roles: { ...matrix.roles, [role]: { ...current, cells: { ...current.cells, ...cells } } },
  })
}

/**
 * `matrix` with `role`'s properties changed and everything else as it was: how an app lets admins
 * administer without reading every row,
 *
 *     roles: withProperties(kitRoles, 'admin', { seesAllRows: false })
 *
 * `checkMatrix` refuses a change to a built-in role's `platform` or `countsAsMember`.
 */
export function withProperties<R extends string>(
  matrix: RoleMatrix<R>,
  role: R,
  properties: Partial<RoleProperties>
): RoleMatrix<R> {
  const current = matrix.roles[role]
  if (!current) throw new RoleMatrixInvariantError([`role "${role}" is not in the matrix`])
  return deepFreeze({ roles: { ...matrix.roles, [role]: { ...current, ...properties } } })
}

/** What an unknown role, or no role, has: no property at all (fails closed). */
const NO_PROPERTIES: RoleProperties = Object.freeze({
  seesAllRows: false,
  platform: false,
  countsAsMember: false,
})

const definitionOf = (matrix: RoleMatrix<string>, role: string | null | undefined) =>
  role && Object.hasOwn(matrix.roles, role) ? matrix.roles[role] : undefined

/** `role`'s properties in `matrix`; none for a role the matrix lacks, or for no role. */
export function roleProperties(
  matrix: RoleMatrix<string>,
  role: string | null | undefined
): RoleProperties {
  const definition = definitionOf(matrix, role)
  if (!definition) return NO_PROPERTIES
  return {
    seesAllRows: definition.seesAllRows === true,
    platform: definition.platform === true,
    countsAsMember: definition.countsAsMember === true,
  }
}

/**
 * Whether `role` holds `action` on EVERY record of the core `subject` in `matrix`: an
 * unconditional, field-free rule naming the action (or `manage`) on the subject (or `all`). A
 * conditional rule does not count — "may update the runs they requested" is not "may update any
 * run". False for a role the matrix lacks. Unit grants are not read: this asks the core matrix.
 */
export function roleHolds(
  matrix: RoleMatrix<string>,
  role: string | null | undefined,
  action: Actions,
  subject: CoreSubject
): boolean {
  const definition = definitionOf(matrix, role)
  if (!definition) return false
  return ([subject, 'all'] as const).some(s =>
    cellRules(definition.cells[s] as RoleCell | undefined).some(
      r => !r.when && !r.fields && (r.actions.includes(action) || r.actions.includes('manage'))
    )
  )
}

/**
 * The roles of `matrix` that hold `action` on every record of `subject` ({@link roleHolds}), in
 * the matrix's order: what a SQL role list (`role IN (…)`) is derived from, so the app's matrix
 * moves it. A platform role is left out unless `platform: true`: "the organisation's admins" never
 * names the platform's visiting role.
 */
export function rolesThatCan(
  matrix: RoleMatrix<string>,
  action: Actions,
  subject: CoreSubject,
  options: { platform?: boolean } = {}
): string[] {
  return Object.keys(matrix.roles).filter(
    role =>
      roleHolds(matrix, role, action, subject) &&
      (options.platform === true || !roleProperties(matrix, role).platform)
  )
}

/**
 * The organisation's own admins: the roles that administer its people (`manage TenantMember`),
 * the platform's visiting role left out — owner and admin in the kit's matrix. Who is told a
 * member joined, and who an ask falls back to.
 */
export function organisationAdmins(matrix: RoleMatrix<string>): string[] {
  return rolesThatCan(matrix, 'manage', 'TenantMember')
}

/** The roles of `matrix` with property `name` on, in the matrix's order. */
export function rolesWith(matrix: RoleMatrix<string>, name: keyof RoleProperties): string[] {
  return Object.keys(matrix.roles).filter(role => roleProperties(matrix, role)[name])
}

/** `can` of a CASL `AbilityBuilder`, as far as the compile calls it. */
type Emit = (
  action: Actions | Actions[],
  subject: CoreSubject,
  fieldsOrConditions?: string[] | Record<string, unknown>,
  conditions?: Record<string, unknown>
) => unknown

/** Whether a cell is a plain list of actions (as opposed to a list of rules). */
export const isActionList = (cell: RoleCell): cell is readonly Actions[] =>
  (cell as readonly unknown[]).every(entry => typeof entry === 'string')

const one = (actions: readonly Actions[]): Actions | Actions[] =>
  actions.length === 1 ? (actions[0] as Actions) : [...actions]

/**
 * Emit `role`'s rules: per non-empty cell, in `CORE_SUBJECTS` order, one `can` per rule (a plain
 * list is one rule), never a `cannot`. Conditions are resolved against `actor`; with no actor a
 * conditional rule matches nothing. `false` when the matrix has no such role (the caller decides
 * what an unknown role gets).
 */
export function compileRole(
  can: Emit,
  matrix: RoleMatrix<string>,
  role: string,
  actor?: Actor | null
): boolean {
  const definition = Object.hasOwn(matrix.roles, role) ? matrix.roles[role] : undefined
  if (!definition) return false
  for (const subject of CORE_SUBJECTS) {
    const cell = definition.cells[subject] as RoleCell | undefined
    if (!cell || cell.length === 0) continue
    if (isActionList(cell)) {
      can(one(cell), subject)
      continue
    }
    for (const rule of cell as readonly CellRule[]) {
      if (rule.actions.length === 0) continue
      const when = rule.when
        ? resolveCondition(rule.when as Readonly<Record<string, ConditionValue>>, actor)
        : undefined
      if (rule.fields) {
        if (when) can(one(rule.actions), subject, [...rule.fields], when)
        else can(one(rule.actions), subject, [...rule.fields])
      } else if (when) can(one(rule.actions), subject, when)
      else can(one(rule.actions), subject)
    }
  }
  return true
}

/** The rules of a cell, a plain list read as one unconditional rule. */
export function cellRules(cell: RoleCell | undefined): readonly CellRule[] {
  if (!cell || cell.length === 0) return []
  return isActionList(cell) ? [{ actions: cell }] : (cell as readonly CellRule[])
}

/** One named error listing every reason a matrix was refused. */
export class RoleMatrixInvariantError extends Error {
  constructor(readonly violations: readonly string[]) {
    super(`The role matrix (kit.roles) was refused:\n  - ${violations.join('\n  - ')}`)
    this.name = 'RoleMatrixInvariantError'
  }
}

const checked = new WeakSet<object>()

/** Whether `matrix` passed {@link checkMatrix}: only such a matrix ever compiles an ability. */
export function isCheckedMatrix(matrix: object): boolean {
  return checked.has(matrix)
}

/** A cell in one canonical text: rules in order, actions sorted, so "the same cell" is comparable. */
const canonicalCell = (cell: RoleCell | undefined): string =>
  JSON.stringify(
    cellRules(cell)
      .filter(r => r.actions.length > 0)
      .map(r => ({ ...r, actions: [...r.actions].sort() }))
  )

/** A cell as a person reads it: `[read]`, or its rules. */
const showCell = (cell: RoleCell | undefined): string =>
  !cell || isActionList(cell) ? `[${(cell ?? []).join(', ')}]` : JSON.stringify(cell)

/** A probe actor: proves a condition resolves and translates, never compared with a record. */
const PROBE_ACTOR: Actor = {
  kind: 'person',
  via: 'session',
  userId: '00000000-0000-4000-8000-000000000000',
  tenantId: '00000000-0000-4000-8000-000000000000',
  role: null,
  groupIds: [],
}

/** Why one rule of `role`'s `subject` cell is refused. */
function ruleProblems(role: string, subject: string, rule: unknown): string[] {
  const v: string[] = []
  const at = `${role} on ${subject}`
  if (typeof rule !== 'object' || rule === null || Array.isArray(rule)) {
    return [`${at}: a cell is a list of actions or a list of rules, not both`]
  }
  const r = rule as Record<string, unknown>
  for (const key of Object.keys(r)) {
    if (!['actions', 'when', 'fields'].includes(key)) v.push(`${at}: a rule has no "${key}"`)
  }
  const actions = Array.isArray(r.actions) ? (r.actions as unknown[]).map(String) : null
  if (!actions || actions.length === 0) v.push(`${at}: a rule names at least one action`)
  for (const action of actions ?? []) {
    if (!(ACTIONS as readonly string[]).includes(action)) {
      v.push(`${at}: "${action}" is not an action`)
    }
  }
  if (r.when !== undefined) {
    v.push(...conditionProblems(subject, r.when, at))
    const allowed = (CONDITIONAL_ACTIONS as Readonly<Record<string, readonly string[]>>)[subject]
    for (const action of actions ?? []) {
      if (allowed && !allowed.includes(action)) {
        v.push(
          `${at}: "${action}" may not carry a condition (on ${subject} only ` +
            `${allowed.join(', ')} may: its reads are listed by a predicate the rules do not reach)`
        )
      }
    }
  }
  if (r.fields !== undefined) {
    const fields = Array.isArray(r.fields) ? (r.fields as unknown[]).map(String) : null
    if (subject !== 'TenantMember') {
      v.push(`${at}: a field rule is written on TenantMember only`)
    } else if (!fields) {
      v.push(`${at}: fields is a list`)
    } else {
      if (actions?.length !== 1 || actions[0] !== 'read') {
        v.push(`${at}: a field rule holds "read" alone`)
      }
      if (r.when !== undefined) v.push(`${at}: a field rule carries no condition`)
      for (const f of fields) {
        if (!(TENANT_MEMBER_FIELDS as readonly string[]).includes(f)) {
          v.push(`${at}: "${f}" is not a roster field`)
        }
      }
      for (const f of TENANT_MEMBER_ALWAYS) {
        if (!fields.includes(f)) v.push(`${at}: every reader of the roster sees "${f}"`)
      }
    }
  }
  return v
}

/**
 * Compile `role`'s cell on a conditioned subject and translate every action of it into a query: a
 * condition with no translation is refused here, at startup, never met at query time.
 */
function translationProblems(role: string, subject: ShapedSubjectType, cell: RoleCell): string[] {
  const { can, build } = new AbilityBuilder(createMongoAbility)
  try {
    compileRole(
      can as unknown as Emit,
      { roles: { [role]: { ...NO_PROPERTIES, cells: { [subject]: cell } } } },
      role,
      PROBE_ACTOR
    )
    const ability = build()
    for (const action of CONDITIONAL_ACTIONS[subject]) {
      abilityToQuery(ability as never, action, subject, textEmitter)
    }
    return []
  } catch (err) {
    if (err instanceof UntranslatableConditionError)
      return [`${role} on ${subject}: ${err.message}`]
    return [`${role} on ${subject}: ${(err as Error).message}`]
  }
}

const PROPERTY_NAMES = ['seesAllRows', 'platform', 'countsAsMember'] as const

/**
 * Why `roles`' properties are refused: each is a boolean; a built-in role keeps the kit's
 * `platform` and `countsAsMember` (support is the platform's and never counted; the other three
 * are the organisation's own). `seesAllRows` is the app's for every role: support's is on in the
 * kit, so the only change to it is off — the platform's visiting role narrowed, never widened.
 */
function propertyProblems(roles: Readonly<Record<string, RoleDefinition | undefined>>): string[] {
  const v: string[] = []
  for (const [role, definition] of Object.entries(roles)) {
    if (!definition) continue
    for (const name of PROPERTY_NAMES) {
      if (typeof (definition as unknown as Record<string, unknown>)[name] !== 'boolean') {
        v.push(`${role}: "${name}" is true or false`)
      }
    }
    const kit = Object.hasOwn(kitRoles.roles, role)
      ? kitRoles.roles[role as MembershipRole]
      : undefined
    if (!kit) continue
    for (const name of ['platform', 'countsAsMember'] as const) {
      if (typeof definition[name] === 'boolean' && definition[name] !== kit[name]) {
        v.push(`${role}: "${name}" is fixed for a built-in role (the kit's is ${kit[name]})`)
      }
    }
  }
  return v
}

/**
 * Refuse a matrix that breaks an invariant, naming every violation at once; return it otherwise.
 * The composition runs it once, when kit-core's unit is built from `kit.roles`.
 */
export function checkMatrix<R extends string>(matrix: RoleMatrix<R>): RoleMatrix<R> {
  const v: string[] = []
  const roles = matrix.roles as Readonly<Record<string, RoleDefinition | undefined>>
  for (const role of BUILT_IN_ROLES) {
    if (!roles[role]) v.push(`built-in role "${role}" is missing`)
  }
  for (const [role, definition] of Object.entries(roles)) {
    if (!(BUILT_IN_ROLES as readonly string[]).includes(role)) {
      v.push(
        role === 'globalAdmin'
          ? '"globalAdmin" is the platform flag, never a role of the matrix'
          : `role "${role}" is not a built-in role (adding roles is not supported yet)`
      )
      continue
    }
    for (const [subject, cell] of Object.entries(definition?.cells ?? {})) {
      if (!(CORE_SUBJECTS as readonly string[]).includes(subject)) {
        v.push(
          `${role} has a cell on "${subject}", which is not a core subject (a unit's own ` +
            "subjects are granted by the unit's grants)"
        )
      }
      const list = (cell ?? []) as RoleCell
      if (!Array.isArray(list)) {
        v.push(`${role} on ${subject}: a cell is a list`)
        continue
      }
      if (isActionList(list)) {
        for (const action of list) {
          if (!(ACTIONS as readonly string[]).includes(action)) {
            v.push(`${role} on ${subject}: "${action}" is not an action`)
          }
        }
      } else {
        const before = v.length
        for (const rule of list as readonly unknown[]) v.push(...ruleProblems(role, subject, rule))
        const shaped = Object.hasOwn(SUBJECT_FIELDS, subject)
        if (v.length === before && shaped && cellRules(list).some(r => r.when)) {
          v.push(...translationProblems(role, subject as ShapedSubjectType, list))
        }
      }
      if (
        role !== 'support' &&
        (PLATFORM_SUBJECTS as readonly string[]).includes(subject) &&
        list.length > 0
      ) {
        v.push(`${role} may not hold ${subject}: only the platform reaches it`)
      }
    }
  }
  v.push(...propertyProblems(roles))
  const owner = roles.owner?.cells
  for (const subject of OWNER_GOVERNANCE) {
    const held = owner ? cellRules(owner[subject] as RoleCell | undefined) : []
    if (owner && !held.some(r => r.actions.includes('manage') && !r.when && !r.fields)) {
      const partly = held.some(r => r.actions.includes('manage'))
      v.push(
        `owner must manage ${subject}` +
          (partly ? ', on every record and every field (no condition, no field list)' : '')
      )
    }
  }
  const support = roles.support?.cells
  if (support) {
    const kit = kitRoles.roles.support.cells
    for (const subject of CORE_SUBJECTS) {
      const mine = support[subject] as RoleCell | undefined
      if (!mine || mine.length === 0) continue
      const theirs = kit[subject] as RoleCell | undefined
      if (canonicalCell(mine) !== canonicalCell(theirs)) {
        v.push(
          `support on ${subject}: the platform's visiting role may lose a cell, never change or ` +
            `gain one (the kit's is ${showCell(theirs)})`
        )
      }
    }
  }
  if (v.length > 0) throw new RoleMatrixInvariantError(v)
  checked.add(matrix)
  return matrix
}
