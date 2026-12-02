/**
 * One person's ability, as CASL rules: the global admin's `manage all`, or the role matrix's cells
 * for their tenant role (`./roles.ts`, the app's `kit.roles`, carried by kit-core's unit), then
 * each unit's `grants`, then the feature `access` rules. Pure: no logger, no DB, no Hono. The
 * server builds it (the auth middleware, an API key, an MCP token, an agent run's requester, a
 * plugin's `memberCan`); the UI's `AbilityProvider` only unpacks the rules it is sent
 * (`packRules`). Owner-ONLY actions (delete tenant, transfer ownership) are NOT here: routes check
 * `role === 'owner'` explicitly (`isOwnerLevel`), because `manage Tenant` is also granted to
 * `support` and to global admins.
 */
import { AbilityBuilder, createMongoAbility, type RawRuleOf } from '@casl/ability'
import { packRules as caslPackRules, unpackRules as caslUnpackRules } from '@casl/ability/extra'
import {
  type AppAbility,
  type EffectiveRole,
  featureSubject,
  type PackedRule,
  type PackedRules,
  type Role,
} from '@rocketflare/shared/kit/permissions'
import { type CoreUnit, KIT_UNIT_IDS, ownerUnitId } from '../api/units'
import type { Actor } from './conditions'
import { type DomainRoles, unitRoleOf } from './domains'
import { compileRole, isCheckedMatrix, type RoleMatrix } from './roles'

type Can = AbilityBuilder<AppAbility>['can']
type Cannot = AbilityBuilder<AppAbility>['cannot']

/** What the matrix may vary on. `features` are resolved by the app (tenant flag, KV, env). */
export interface AbilityContext {
  role: Role | null
  isGlobalAdmin: boolean
  features: readonly string[]
  /**
   * Per-unit roles raised by domain grants (`./domains.ts`). Read ONLY for a unit's own `grants`;
   * the core matrix always runs on `role`. Absent or `{}`: every unit runs on `role`, as before.
   */
  domainRoles?: DomainRoles
  /**
   * Who is asking (`./conditions.ts`): what a cell's condition names ("the runs THEY requested").
   * Absent or null: every conditional rule matches nothing — a caller that did not say who is
   * asking holds only the unconditional rules.
   */
  actor?: Actor | null
}

export type RoleGrant = (can: Can, cannot: Cannot, ctx: AbilityContext) => void

/** `features: ['reports']` → `can('access', 'Feature:reports')`. Additive only. */
export function applyFeatureFlags(can: Can, features: readonly string[]): void {
  for (const feature of features) can('access', featureSubject(feature))
}

/** `isGlobalAdmin` wins; otherwise the membership role; null → an ability that permits nothing. */
export function getEffectiveRole(session: {
  isGlobalAdmin?: boolean | null
  tenantUser?: { role: Role } | null
  role?: Role | null
}): EffectiveRole | null {
  if (session.isGlobalAdmin) return 'globalAdmin'
  return session.tenantUser?.role ?? session.role ?? null
}

/** A unit list with no role matrix, or one carried where it may not be. */
export class RoleMatrixMissingError extends Error {
  constructor(reason: string) {
    super(
      `buildAbility: ${reason}. The role matrix is the app's \`kit.roles\`, carried by kit-core's ` +
        `unit (\`${KIT_UNIT_IDS.core}\`, built by \`createKitCoreUnit(roles)\`); pass the app's whole ` +
        'unit list (`kit.units`, `unitsOf(c)`).'
    )
    this.name = 'RoleMatrixMissingError'
  }
}

/**
 * A membership role the matrix does not define.
 *
 * @deprecated No longer thrown: `buildAbility` gives a role the matrix lacks the empty ability
 * (`isUnknownRoleAbility` tells it apart, and the auth middleware logs it).
 */
export class UnknownRoleError extends Error {
  constructor(readonly role: string) {
    super(`buildAbility: role "${role}" is not in the role matrix (kit.roles)`)
    this.name = 'UnknownRoleError'
  }
}

/**
 * The role matrix `units` carries: kit-core's unit holds it, no other unit may, and it must have
 * passed `checkMatrix` (which building kit-core's unit does).
 */
export function roleMatrixOf(units: readonly CoreUnit[]): RoleMatrix<string> {
  let found: RoleMatrix<string> | undefined
  for (const unit of units) {
    if (!unit.roles) continue
    if (unit.kind !== 'kit' || unit.id !== KIT_UNIT_IDS.core) {
      throw new RoleMatrixMissingError(`unit "${unit.id}" carries a role matrix`)
    }
    if (found) throw new RoleMatrixMissingError('the unit list carries two role matrices')
    found = unit.roles
  }
  if (!found) throw new RoleMatrixMissingError('the unit list carries no role matrix')
  if (!isCheckedMatrix(found)) {
    throw new RoleMatrixMissingError('the role matrix did not pass checkMatrix')
  }
  return found
}

/**
 * The ability for one person in one tenant: the global admin's `manage all` (code, never the
 * matrix) or the matrix's cells for the tenant role, then each unit's `grants` in `units` order
 * (the app's `kit.units`, the kit's own first). Pure over what it is handed.
 */
export function buildAbility(ctx: AbilityContext, units: readonly CoreUnit[]): AppAbility {
  const { can, cannot, build } = new AbilityBuilder<AppAbility>(createMongoAbility)
  const effective = getEffectiveRole(ctx)
  // The matrix is required to compile a role; a global admin, or nobody, compiles none, so a unit
  // list without one still builds their ability (it is then read as having no role properties).
  const matrix =
    effective && effective !== 'globalAdmin' ? roleMatrixOf(units) : roleMatrixIfAny(units)
  if (
    effective &&
    effective !== 'globalAdmin' &&
    !compileRole(can as never, matrix as RoleMatrix<string>, effective, ctx.actor)
  ) {
    // A stored role the app's matrix no longer has (a role removed while rows still hold it):
    // nothing at all — no cell, no unit grant, no feature — never another role's rules.
    const empty = build()
    UNKNOWN_ROLE.set(empty, effective)
    if (matrix) COMPILED_FROM.set(empty, matrix)
    return empty
  }
  if (effective) {
    if (effective === 'globalAdmin') can('manage', 'all')
    // A unit's rules run AFTER core's, over its OWN subjects. Additive only: CASL has
    // no way to take a rule back except `cannot`, and a unit that revoked a core grant would
    // change what every role may do by being installed. Each governed unit runs on the person's
    // role IN THAT UNIT — a domain grant may raise it there — so a grant reaches that unit's
    // subjects and nothing else; the core matrix above never sees it. A kit unit is nobody's to
    // grant (`ownerUnitId` answers undefined), so its rules always run on the tenant role.
    for (const unit of units) {
      const unitRole = ctx.isGlobalAdmin
        ? ctx.role
        : unitRoleOf(ctx.role, ctx.domainRoles, ownerUnitId(unit))
      if (unitRole === ctx.role) {
        grantOf(unit, effective, matrix)?.(can, cannot, ctx)
      } else if (unitRole) {
        grantOf(unit, unitRole, matrix)?.(can, cannot, { ...ctx, role: unitRole })
      }
    }
  }
  applyFeatureFlags(can, ctx.features)
  const ability = build()
  if (matrix) COMPILED_FROM.set(ability, matrix)
  return ability
}

/**
 * The unit's grant for `role`: its own entry for the role when it names it (an app domain, or a
 * plugin that offered the role), else — for a role the app added — the grant of the built-in role
 * it receives unit grants as (`unitGrantsAs`, its `like` by default), run with that role in the
 * context so a unit only ever sees the roles it was written for; `null`, none.
 */
function grantOf(
  unit: CoreUnit,
  role: string,
  matrix: RoleMatrix<string> | undefined
): ((can: Can, cannot: Cannot, ctx: AbilityContext) => void) | undefined {
  const grants = unit.grants as Readonly<Record<string, RoleGrant | undefined>> | undefined
  if (!grants) return undefined
  const own = Object.hasOwn(grants, role) ? grants[role] : undefined
  if (own) return own
  const as =
    matrix && Object.hasOwn(matrix.roles, role) ? matrix.roles[role]?.unitGrantsAs : undefined
  if (!as || !Object.hasOwn(grants, as)) return undefined
  const grant = grants[as]
  return grant ? (can, cannot, ctx) => grant(can, cannot, { ...ctx, role: as }) : undefined
}

/** The stored role of each ability `buildAbility` left empty because the matrix lacks it. */
const UNKNOWN_ROLE = new WeakMap<object, string>()

/**
 * The stored role `ability` was built for when the app's matrix lacks it (the ability is then
 * empty), else undefined. The auth middleware logs it, once per isolate and role.
 */
export function unknownRoleOf(ability: object | null | undefined): string | undefined {
  return ability ? UNKNOWN_ROLE.get(ability) : undefined
}

/** Which matrix each ability `buildAbility` made was compiled from. */
const COMPILED_FROM = new WeakMap<object, RoleMatrix<string>>()

/** `roleMatrixOf(units)`, or undefined for a unit list that carries none (a hand-built one). */
export function roleMatrixIfAny(
  units: readonly CoreUnit[] | undefined
): RoleMatrix<string> | undefined {
  if (!units) return undefined
  try {
    return roleMatrixOf(units)
  } catch (err) {
    if (err instanceof RoleMatrixMissingError) return undefined
    throw err
  }
}

/**
 * The role matrix `ability` was compiled from — the app's `kit.roles`, as kit-core's unit carried
 * it to `buildAbility`. What the role PROPERTIES of a request are read from
 * (`api/middleware/permissions.ts`), so they can never come from another matrix than its rules.
 * Undefined for an ability `buildAbility` did not make (the empty ability, rules unpacked in the
 * browser).
 */
export function abilityRoles(ability: object | null | undefined): RoleMatrix<string> | undefined {
  return ability ? COMPILED_FROM.get(ability) : undefined
}

/** An ability with no rules — what an unauthenticated request carries. */
export function emptyAbility(): AppAbility {
  return createMongoAbility<AppAbility>([])
}

/** Wire format for `/auth/session.permissions`. */
export function packRules(ability: AppAbility): PackedRule[] {
  return caslPackRules(ability.rules as RawRuleOf<AppAbility>[])
}

/** Client side: `createMongoAbility(unpackRules(session.permissions))`. */
export function unpackRules(rules: PackedRules): RawRuleOf<AppAbility>[] {
  return caslUnpackRules<RawRuleOf<AppAbility>>(rules as PackedRule[])
}

/** Rebuild an ability from packed rules (UI `AbilityProvider`, tests). */
export function abilityFromPackedRules(rules: PackedRules): AppAbility {
  return createMongoAbility<AppAbility>(unpackRules(rules))
}
