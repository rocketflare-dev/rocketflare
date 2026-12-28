/**
 * Tenant roles, the contract half: what each role is CALLED, its badge's tone, its rank, who may
 * be given it and where, and the role facts the browser needs — the kit's four (`owner`, `admin`,
 * `member`, `support`) and the roles an app adds beside them.
 *
 * An app adds a role in ONE place, its shared composition (`packages/shared/src/units.ts`):
 *
 *     export const APP_ROLES = defineRoles({
 *       reviewer: { label: 'Reviewer', rank: 150, like: 'member' },
 *     })
 *
 * which `buildKitContracts(units, APP_ROLES)` turns into `contracts.roles` (this module's
 * {@link RoleContracts}), registered for generic code as `KitRegistry['roles']`. The server reads the
 * same object: `withAppRoles(kitRoles, contracts.roles)` adds each role to the role matrix as a copy
 * of the built-in role it is `like` (its cells, its row posture, its unit grants), and the app then
 * changes its cells as it changes any role's (`withCells`). Kit code reads the role set from what it
 * is handed, never from an import of the app.
 *
 * `rank` is ORDER, never authority: display order (highest first), "accepting an invitation never
 * lowers a membership", and whether a domain grant raises a person's role in one unit. Who may give
 * a role is the matrix (`manage Invitation`, `manage TenantMember`) and the owner backstops in code.
 *
 * Generic: zod only. With no role added the contracts are the kit's four, and every schema built
 * from them accepts exactly what the static schemas in `../org/tenants.ts` accept.
 */
import { z } from 'zod'
import type { RegisteredRole } from './registry'

/** The roles every app has. `owner` and `support` have fixed meanings; the other two are policy. */
export const BUILT_IN_ROLE_KEYS = ['owner', 'admin', 'member', 'support'] as const
export type BuiltInRole = (typeof BUILT_IN_ROLE_KEYS)[number]

/** The built-in roles an added role may start from: their cells, posture and unit grants. */
type RoleBase = 'admin' | 'member'

/** A badge's colour, by name (each one safelisted in the UI's stylesheet). */
export type RoleTone = 'primary' | 'secondary' | 'accent' | 'info' | 'warning' | 'ghost'

/** One role, as the app declares an added one. */
export interface AddedRole {
  /** What the role is called on screen. */
  readonly label: string
  /** Order only: above `member` (100) and below `owner` (300); `admin` is 200. */
  readonly rank: number
  /** The built-in role it starts as: its cells, `seesAllRows`, `countsAsMember` and unit grants. */
  readonly like: RoleBase
  /** The badge's colour; `ghost` when absent. */
  readonly tone?: RoleTone
  /** An invitation, a role change or an access-request approval may give it. Default true. */
  readonly invite?: boolean
  /** `OIDC_ROLE_MAP` (and an identity plugin) may map an issuer's role to it. Default true. */
  readonly idp?: boolean
  /** Counted among the organisation's people (Home's team card). Default: its base's. */
  readonly countsAsMember?: boolean
  /** Row visibility does not narrow it (the server's `seesAllRows`). Default: its base's. */
  readonly seesAllRows?: boolean
  /**
   * Which built-in role's unit grants it receives on each plugin's and domain's own subjects: its
   * base (the default), another built-in role, or `null` for none (the app's own matrix decides).
   * A unit that names the role in its `grants` is read for it first.
   */
  readonly unitGrantsAs?: RoleBase | null
  /**
   * An outside party's role, shut by default: its session resolves only on these path prefixes
   * and on the session plumbing every signed-in person needs (`CONFINED_ROLE_SESSION_PATHS`); every
   * other door (each authed mount, the WebSocket, the CLI handoff, the OAuth consent) answers 403
   * `role_confined`, and an API key or an MCP token held in the role never resolves. A route added
   * later is shut to it without anyone remembering to shut it. Absent: not confined.
   */
  readonly confinedTo?: readonly string[]
  /**
   * An outside person's role (a partner's staff, a member of a public site), as opposed to staff.
   * It starts from NOTHING rather than from its `like` role: its one core cell reads the
   * organisation's name and brand, and it receives a unit's grants only where the unit names the
   * role itself. On the app's own host it is a confined role with no path of its own, so only the
   * session plumbing (`CONFINED_ROLE_SESSION_PATHS`) answers it. Nobody can be given it: `invite`,
   * `idp`, `countsAsMember` and `seesAllRows` are false, `unitGrantsAs` is `null` and `confinedTo`
   * is `[]`, whether written or left out, and any other value is refused. `like` is `'member'`
   * (nothing is copied from it) and `rank` is below member's 100, so a staff invitation raises it.
   * The organisation's roster leaves its holders out for everyone without `read ExternalMember`.
   */
  readonly external?: boolean
}

/**
 * The paths a confined role's session always resolves on: who am I, switch organisation, sign out,
 * accept an invitation, and development's quick login, which is 404 in every other environment.
 */
export const CONFINED_ROLE_SESSION_PATHS = [
  '/auth/session',
  '/auth/select-tenant',
  '/auth/logout',
  '/auth/dev-login',
  '/api/invite',
] as const

/**
 * The kit's routes a confined role's `confinedTo` may name besides an app unit's own: each answers
 * only the signed-in person's own rows in the organisation — the inbox (`/api/notifications`: list,
 * unread count, mark read) and their profile and preferences (`/api/me`). The kit's list, checked
 * on the app's first request (`unitsMiddleware`); every other kit route stays unconfinable. A
 * route joins it only when nothing under it answers another person's or the organisation's rows.
 */
export const CONFINABLE_KIT_PREFIXES: readonly string[] = Object.freeze([
  '/api/notifications',
  '/api/me',
])

/** One role, resolved: every role, built-in or added, has every field. */
export interface RoleContract {
  readonly label: string
  readonly rank: number
  readonly tone: RoleTone
  readonly invite: boolean
  readonly idp: boolean
  /** The platform's visiting role (`support` alone): never assigned, never counted. */
  readonly platform: boolean
  readonly countsAsMember: boolean
  readonly seesAllRows: boolean
  /** The built-in role an added role starts as; `null` for a built-in role. */
  readonly like: RoleBase | null
  /** Which built-in role's unit grants it receives; a built-in role its own. */
  readonly unitGrantsAs: BuiltInRole | null
  /** The path prefixes a confined role's session resolves on (`AddedRole.confinedTo`); else null. */
  readonly confinedTo: readonly string[] | null
  /** An outside person's role (`AddedRole.external`); absent reads as false. */
  readonly external?: boolean
}

/** The kit's four. `owner` is never mapped from an issuer; `support` is never given at all. */
export const BUILT_IN_ROLE_CONTRACTS: Readonly<Record<BuiltInRole, RoleContract>> = {
  owner: role('Owner', 300, 'primary', true, false, false, true, true, 'owner'),
  admin: role('Admin', 200, 'secondary', true, true, false, true, true, 'admin'),
  member: role('Member', 100, 'ghost', true, true, false, true, false, 'member'),
  support: role('Support', 200, 'warning', false, false, true, false, true, 'support'),
}

function role(
  label: string,
  rank: number,
  tone: RoleTone,
  invite: boolean,
  idp: boolean,
  platform: boolean,
  countsAsMember: boolean,
  seesAllRows: boolean,
  unitGrantsAs: BuiltInRole
): RoleContract {
  return {
    label,
    rank,
    tone,
    invite,
    idp,
    platform,
    countsAsMember,
    seesAllRows,
    like: null,
    unitGrantsAs,
    confinedTo: null,
    external: false,
  }
}

/** The roles an app adds, by key. */
export type AddedRoles = Readonly<Record<string, AddedRole>>

/** The role keys a declaration gives: the kit's four and the app's. */
export type RoleKeyFrom<A extends AddedRoles> = BuiltInRole | (keyof A & string)

/** The app's added roles, typed by key; checked when the contracts are built. */
export const defineRoles = <const A extends AddedRoles>(roles: A): A => roles

/** A role declaration the contracts refuse. */
export class RoleDeclarationError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`The app's roles were refused:\n  - ${problems.join('\n  - ')}`)
    this.name = 'RoleDeclarationError'
  }
}

/** A role key: a lower-case letter, then letters, digits, `-` or `_`; at most 32. */
export const ROLE_KEY_RE = /^[a-z][a-zA-Z0-9_-]{0,31}$/

/**
 * Everything the kit's code, its UI and its CLI need to know about the app's roles. Built once by
 * {@link buildRoleContracts}; `contracts.roles`.
 */
export interface RoleContracts<R extends string = string> {
  /** Every role, highest rank first (a tie in declaration order, the kit's four first). */
  readonly keys: readonly R[]
  readonly definitions: Readonly<Record<R, RoleContract>>
  /** What a membership row may hold. */
  readonly roleSchema: z.ZodType<R>
  /** What an invitation, a role change or an access-request approval may give. */
  readonly assignableRoleSchema: z.ZodType<Exclude<R, 'support'>>
  /** What an issuer's role may map to (`OIDC_ROLE_MAP`, an identity plugin). */
  readonly idpRoleSchema: z.ZodType<Exclude<R, 'owner' | 'support'>>
  /** The role a person joins a single-tenant organisation with. */
  readonly joinRole: Exclude<R, 'owner' | 'support'>
  /**
   * The roles whose members see feature flags ahead of rollout (`RoleContractOptions`); empty
   * unless the app names some.
   */
  readonly aheadOfRollout: readonly Exclude<R, 'support'>[]
}

/** Options for {@link buildRoleContracts}. */
export interface RoleContractOptions<R extends string> {
  /** The role a person joins a single-tenant organisation with: `member` unless the app says. */
  readonly joinRole?: R
  /**
   * The roles whose members see a feature flag ahead of its rollout: on while the flag is `off`,
   * at any rollout percentage, and when it has no row and an `off` default. A tenant's override
   * still decides for that organisation, and a flag this deployment does not ship
   * (`environmentGated`, not in `FEATURES_ENABLED`) stays off: the cohort runs ahead of the
   * rollout, never of a switch. Flags only: it opens no domain an organisation switched off, and
   * grants no permission. Built-in roles may be named (an app's cohort may include its owners);
   * `support`, the platform's visiting role, may not. None by default.
   */
  readonly aheadOfRollout?: readonly R[]
}

/** Every field an added role may be declared with; any other key is refused. */
const DECLARATION_KEYS = {
  label: true,
  rank: true,
  tone: true,
  invite: true,
  idp: true,
  countsAsMember: true,
  seesAllRows: true,
  like: true,
  unitGrantsAs: true,
  confinedTo: true,
  external: true,
} as const satisfies Record<keyof AddedRole, true>

/** A confined role's prefix: below `/api`, whole safe segments, no `.` segment or trailing `/`. */
const CONFINED_PREFIX_RE = /^\/api(\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/

/**
 * What is wrong with an added role's `confinedTo`. A confined role is an outside party's: its
 * prefixes are API paths (`/api/<segment>…`; the session plumbing is the kit's), there is at least
 * one, and it never carries an admin's authority: `like` is `member`, `unitGrantsAs` is `member`
 * or `null` (never `admin` or `owner`, checked at run time too), and its rank is below `admin`'s.
 */
function confinementProblems(key: string, decl: AddedRole): string[] {
  const out: string[] = []
  const prefixes: unknown = decl.confinedTo
  if (!Array.isArray(prefixes) || prefixes.length === 0) {
    out.push(`${key}: confinedTo lists at least one path prefix`)
  } else {
    for (const p of prefixes) {
      if (typeof p !== 'string' || !CONFINED_PREFIX_RE.test(p)) {
        out.push(
          `${key}: confinedTo prefix ${JSON.stringify(p)} is not a path below /api/ (whole segments; no '.' segment or trailing '/')`
        )
      }
    }
  }
  const grantsAs: unknown = decl.unitGrantsAs
  if (
    (decl.like as unknown) !== 'member' ||
    (grantsAs !== undefined && grantsAs !== null && grantsAs !== 'member')
  ) {
    out.push(
      `${key}: a confined role is never an admin (like is "member"; unitGrantsAs is "member" or null)`
    )
  }
  if (typeof decl.rank === 'number' && decl.rank >= BUILT_IN_ROLE_CONTRACTS.admin.rank) {
    out.push(
      `${key}: a confined role's rank ${decl.rank} is not below admin's (${BUILT_IN_ROLE_CONTRACTS.admin.rank})`
    )
  }
  return out
}

/** What `external: true` fixes: the only value each of these fields may be written with. */
const EXTERNAL_FIXED = {
  like: 'member',
  invite: false,
  idp: false,
  countsAsMember: false,
  seesAllRows: false,
  unitGrantsAs: null,
} as const satisfies Partial<AddedRole>

/** What is wrong with an external role's declaration (`AddedRole.external`). */
function externalProblems(key: string, decl: AddedRole): string[] {
  const out: string[] = []
  for (const [field, only] of Object.entries(EXTERNAL_FIXED)) {
    const given: unknown = decl[field as keyof AddedRole]
    if (given !== undefined && given !== only) {
      out.push(`${key}: an external role's ${field} is ${JSON.stringify(only)}`)
    }
  }
  const confinedTo: unknown = decl.confinedTo
  if (confinedTo !== undefined && !(Array.isArray(confinedTo) && confinedTo.length === 0)) {
    out.push(`${key}: an external role's confinedTo is [] (it reaches no path of this app's host)`)
  }
  const member = BUILT_IN_ROLE_CONTRACTS.member.rank
  if (typeof decl.rank === 'number' && decl.rank >= member) {
    out.push(`${key}: an external role's rank ${decl.rank} is not below member's (${member})`)
  }
  return out
}

/**
 * The contracts for the kit's four and `added`. Throws {@link RoleDeclarationError} listing every
 * problem: a key named like a built-in role (or `globalAdmin`), a malformed key, a field no role has, a rank at or above
 * `owner`'s or not a number, an unknown base, a join role nobody may be given, a `confinedTo` that
 * is empty, lists a prefix outside `/api/`, or is on a role carrying an admin's authority, an
 * `external` role written with any value but the ones it fixes.
 */
export function buildRoleContracts<const A extends AddedRoles = Record<never, AddedRole>>(
  added: A = {} as A,
  options: RoleContractOptions<RoleKeyFrom<A>> = {}
): RoleContracts<RoleKeyFrom<A>> {
  type R = RoleKeyFrom<A>
  const problems: string[] = []
  const definitions: Record<string, RoleContract> = { ...BUILT_IN_ROLE_CONTRACTS }
  for (const [key, decl] of Object.entries(added)) {
    if (Object.hasOwn(BUILT_IN_ROLE_CONTRACTS, key) || key === 'globalAdmin') {
      problems.push(`"${key}" is a built-in role's name`)
      continue
    }
    // A misspelt `external` or `confinedTo` would otherwise declare an ordinary member of staff.
    for (const field of Object.keys(decl)) {
      if (!Object.hasOwn(DECLARATION_KEYS, field)) {
        problems.push(
          `${key}: "${field}" is not a field of a role (${Object.keys(DECLARATION_KEYS).join(', ')})`
        )
      }
    }
    if (!ROLE_KEY_RE.test(key)) problems.push(`"${key}" is not a role key (${ROLE_KEY_RE})`)
    const base = BUILT_IN_ROLE_CONTRACTS[decl.like as RoleBase] as RoleContract | undefined
    if (decl.like !== 'admin' && decl.like !== 'member') {
      problems.push(`${key}: like is "admin" or "member"`)
    }
    if (typeof decl.rank !== 'number' || !Number.isFinite(decl.rank)) {
      problems.push(`${key}: rank is a number`)
    } else if (decl.rank >= BUILT_IN_ROLE_CONTRACTS.owner.rank) {
      problems.push(
        `${key}: rank ${decl.rank} is not below owner's (${BUILT_IN_ROLE_CONTRACTS.owner.rank})`
      )
    }
    if (typeof decl.label !== 'string' || decl.label.trim() === '')
      problems.push(`${key}: no label`)
    const grantsAs: unknown = decl.unitGrantsAs
    if (
      grantsAs !== undefined &&
      grantsAs !== null &&
      grantsAs !== 'admin' &&
      grantsAs !== 'member'
    ) {
      problems.push(
        `${key}: unitGrantsAs is "admin", "member" or null, never ${JSON.stringify(grantsAs)}`
      )
    }
    const external = decl.external === true
    if (decl.external !== undefined && typeof (decl.external as unknown) !== 'boolean') {
      problems.push(`${key}: external is true or false`)
    }
    if (external) problems.push(...externalProblems(key, decl))
    else if (decl.confinedTo !== undefined) problems.push(...confinementProblems(key, decl))
    if (!base) continue
    definitions[key] = {
      label: decl.label,
      rank: decl.rank,
      tone: decl.tone ?? 'ghost',
      invite: decl.invite ?? true,
      idp: decl.idp ?? true,
      platform: false,
      countsAsMember: decl.countsAsMember ?? base.countsAsMember,
      seesAllRows: decl.seesAllRows ?? base.seesAllRows,
      like: decl.like,
      unitGrantsAs: decl.unitGrantsAs === undefined ? decl.like : decl.unitGrantsAs,
      confinedTo: decl.confinedTo ? [...decl.confinedTo] : null,
      external,
      // Fixed, whatever was written (a different value is refused above).
      ...(external && { ...EXTERNAL_FIXED, confinedTo: [] }),
    }
  }
  const keys = Object.keys(definitions)
    .map((key, i) => ({ key, i }))
    .sort((a, b) => (definitions[b.key]?.rank ?? 0) - (definitions[a.key]?.rank ?? 0) || a.i - b.i)
    .map(e => e.key)
  const where = (test: (r: RoleContract) => boolean) =>
    keys.filter(k => test(definitions[k] as RoleContract)) as [string, ...string[]]
  const assignable = where(r => r.invite && !r.platform)
  const idp = where(r => r.idp && !r.platform && r !== definitions.owner)
  const joinRole = options.joinRole ?? 'member'
  if (!idp.includes(joinRole) || !assignable.includes(joinRole)) {
    problems.push(`joinRole "${joinRole}" is not a role a person may be given`)
  }
  const aheadOfRollout = [...new Set(options.aheadOfRollout ?? [])]
  for (const key of aheadOfRollout) {
    if (!Object.hasOwn(definitions, key)) {
      problems.push(`aheadOfRollout names "${key}", which is not a role`)
    } else if (definitions[key]?.platform) {
      problems.push(`aheadOfRollout names "${key}", the platform's visiting role`)
    }
  }
  if (problems.length > 0) throw new RoleDeclarationError(problems)
  return {
    keys: keys as R[],
    definitions: definitions as Record<R, RoleContract>,
    roleSchema: z.enum(keys as [string, ...string[]]) as unknown as z.ZodType<R>,
    assignableRoleSchema: z.enum(assignable) as unknown as z.ZodType<Exclude<R, 'support'>>,
    idpRoleSchema: z.enum(idp) as unknown as z.ZodType<Exclude<R, 'owner' | 'support'>>,
    joinRole: joinRole as Exclude<R, 'owner' | 'support'>,
    aheadOfRollout: aheadOfRollout as Exclude<R, 'support'>[],
  }
}

/**
 * Whether a member holding `role` sees feature flags ahead of rollout
 * (`RoleContractOptions.aheadOfRollout`). No role, or a role the app no longer has, never does.
 */
export function runsAheadOfRolloutIn(
  roles: Pick<RoleContracts, 'aheadOfRollout'>,
  role: string | null | undefined
): boolean {
  return !!role && (roles.aheadOfRollout as readonly string[]).includes(role)
}

/** What a role is called: its label, or the stored key itself for a role the app no longer has. */
export function roleLabelIn(roles: Pick<RoleContracts, 'definitions'>, role: string): string {
  return roleIn(roles, role)?.label ?? role
}

/** A role's rank; below every role for one the app no longer has (it never outranks a real one). */
export function roleRankIn(roles: Pick<RoleContracts, 'definitions'>, role: string): number {
  return roleIn(roles, role)?.rank ?? Number.NEGATIVE_INFINITY
}

/** A role's contract, or undefined for a role the app no longer has. */
export function roleIn(
  roles: Pick<RoleContracts, 'definitions'>,
  role: string | null | undefined
): RoleContract | undefined {
  return role && Object.hasOwn(roles.definitions, role)
    ? (roles.definitions as Record<string, RoleContract>)[role]
    : undefined
}

/**
 * Whether the app declares `role` external (`AddedRole.external`). False for no role, and for one the
 * app no longer has, which the server treats as external in every way but one: an owner or an admin
 * may give its holder a role that exists.
 */
export function isExternalRoleIn(
  roles: Pick<RoleContracts, 'definitions'>,
  role: string | null | undefined
): boolean {
  return roleIn(roles, role)?.external === true
}

/**
 * A role as a row HOLDS it, on a RESPONSE: any stored key, typed as the app's roles. A role the
 * app removed from its declaration while rows still hold it passes through, so the roster still
 * lists that person and an owner can give them a role that exists; the session still lists that
 * organisation (whose ability is empty). Every reader looks a held role up with a fallback
 * ({@link roleIn}, {@link roleLabelIn}). A REQUEST always validates against the app's set
 * (`assignableRoleSchema`).
 */
export const heldRoleSchema = z.string().min(1).max(64) as unknown as z.ZodType<RegisteredRole>
