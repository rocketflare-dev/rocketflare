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
 * Pure data and pure functions: no logger, no database.
 */
import {
  ACTIONS,
  type Actions,
  CORE_SUBJECTS,
  type CoreSubject,
} from '@rocketflare/shared/kit/permissions'
import type { RegisteredRole } from '@rocketflare/shared/kit/registry'
import type { MembershipRole } from '@rocketflare/shared/tenants'

/** One role × one core subject: the actions held there. `[]` (or absent) holds nothing. */
export type RoleCell = readonly Actions[]

/** A role's cells, by core subject. */
export type RoleCells = Readonly<Partial<Record<CoreSubject, RoleCell>>>

export interface RoleDefinition {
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
 * | ApiKey         | manage | manage | manage  | read   |
 * | Notification   | manage | manage | manage  | manage |
 * | ActivityEvent  | manage | manage | manage  | read   |
 * | File           | manage | manage | manage  | create+read (own-file delete is the service's owner check) |
 * | AiConfig       | manage | manage | manage  | read   |
 * | Prompt         | manage | manage | manage  | read   |
 * | Conversation   | manage | manage | manage  | manage (own only — the service filters by user) |
 * | AgentRun       | manage | manage | manage  | manage (own only — admin+ see every run) |
 * | Document       | manage | manage | manage  | create+read (own-document delete is the service's owner check) |
 * | Group          | manage | manage | manage  | read (a member's reads are their OWN groups) |
 * | Trace          | read   | read   | read    | –      (spans hold other people's prompts) |
 * | Feedback       | create+read | create+read | create+read | create (on answers they can read) |
 * | KnowledgeFact  | manage | manage | manage  | read+update (own review items — the service's check) |
 * | McpSettings    | manage | manage | –       | –      (a member's own connections are a service predicate) |
 */
export const kitRoles: RoleMatrix<MembershipRole> = deepFreeze({
  roles: {
    owner: { cells: { Tenant: manage, ...adminCells, McpSettings: manage } },
    // Who may connect an AI client, and what it may call, is the organisation's own decision —
    // a visiting support role neither makes nor sees it, so `McpSettings` is not in `adminCells`.
    admin: { cells: { Tenant: read, ...adminCells, McpSettings: manage } },
    // A global admin visiting from /admin: admin cells, the organisation, and every feature.
    support: { cells: { all: ['access'], Tenant: manage, ...adminCells } },
    member: {
      cells: {
        Tenant: read,
        TenantMember: read,
        Invitation: read,
        ApiKey: read,
        Notification: manage,
        ActivityEvent: read,
        // Anyone may upload; deleting someone else's file needs `delete File` (admin+).
        File: ['create', 'read'],
        AiConfig: read,
        Prompt: read,
        // Chat is for everyone; ownership is the service's user filter.
        Conversation: manage,
        // Anyone may start a run; a member lists and cancels their OWN (a service predicate).
        AgentRun: manage,
        // Anyone may ingest text and search; deleting someone else's document needs `delete`.
        Document: ['create', 'read'],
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
    roles: { ...matrix.roles, [role]: { cells: { ...current.cells, ...cells } } },
  })
}

/** `can` of a CASL `AbilityBuilder`, as far as the compile calls it. */
type Emit = (action: Actions | Actions[], subject: CoreSubject) => unknown

/**
 * Emit `role`'s rules: one `can` per non-empty cell, in `CORE_SUBJECTS` order, never a `cannot`.
 * `false` when the matrix has no such role (the caller decides what an unknown role gets).
 */
export function compileRole(can: Emit, matrix: RoleMatrix<string>, role: string): boolean {
  const definition = Object.hasOwn(matrix.roles, role) ? matrix.roles[role] : undefined
  if (!definition) return false
  for (const subject of CORE_SUBJECTS) {
    const cell = definition.cells[subject]
    if (!cell || cell.length === 0) continue
    can(cell.length === 1 ? (cell[0] as Actions) : [...cell], subject)
  }
  return true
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

const sameActions = (a: RoleCell | undefined, b: RoleCell | undefined) =>
  [...(a ?? [])].sort().join(',') === [...(b ?? [])].sort().join(',')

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
      for (const action of cell ?? []) {
        if (!(ACTIONS as readonly string[]).includes(action)) {
          v.push(`${role} on ${subject}: "${action}" is not an action`)
        }
      }
      if (
        role !== 'support' &&
        (PLATFORM_SUBJECTS as readonly string[]).includes(subject) &&
        (cell?.length ?? 0) > 0
      ) {
        v.push(`${role} may not hold ${subject}: only the platform reaches it`)
      }
    }
  }
  const owner = roles.owner?.cells
  for (const subject of OWNER_GOVERNANCE) {
    if (owner && !owner[subject]?.includes('manage')) {
      v.push(`owner must manage ${subject}`)
    }
  }
  const support = roles.support?.cells
  if (support) {
    const kit = kitRoles.roles.support.cells
    for (const subject of CORE_SUBJECTS) {
      const mine = support[subject]
      if (!mine || mine.length === 0) continue
      if (!sameActions(mine, kit[subject])) {
        v.push(
          `support on ${subject}: the platform's visiting role may lose a cell, never change or ` +
            `gain one (the kit's is [${(kit[subject] ?? []).join(', ')}])`
        )
      }
    }
  }
  if (v.length > 0) throw new RoleMatrixInvariantError(v)
  checked.add(matrix)
  return matrix
}
