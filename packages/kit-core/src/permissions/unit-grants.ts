/**
 * Unit-grant confinement: a plugin's or a domain's `grants` may name only the subjects that unit
 * declares (`subjects` on its contract half). A grant on a core subject would change what a
 * built-in role may do merely by installing the unit, and inside a domain a group's grant would
 * turn "admin of this domain" into tenant-wide power on that subject; a grant on another unit's
 * subject reaches into a unit it does not own.
 *
 * Reported, not yet refused: `unitGrantScope` runs every unit's grants against a recorder and lists
 * each subject outside the unit's own, and the app logs the list once per isolate when it builds
 * its Hono app (`api/index.ts`). `buildAbility` still runs such a rule exactly as before. One case is
 * refused: a grant to an EXTERNAL role on a core subject (`assertExternalGrants`).
 */
import { CORE_SUBJECTS } from '@rocketflare/kit-contracts/registry/permissions'
import type { CoreUnit } from '../units/units'
import { type AbilityContext, roleMatrixIfAny } from './internal/abilities'
import { externalRoles } from './roles'

/** A unit's contract half, as far as confinement reads it: its id and the subjects it declares. */
export interface DeclaredSubjects {
  readonly id: string
  readonly subjects?: readonly string[]
}

export interface UnitGrantScopeFinding {
  readonly unit: string
  /** The grants key the rule was emitted under (a role, or `globalAdmin`). */
  readonly role: string
  readonly subject: string
  /** Whose the subject is: a core subject, another unit's (`unit:<id>`), or nobody's. */
  readonly owner: string
}

const asList = (subject: unknown): string[] =>
  Array.isArray(subject) ? subject.map(String) : [String(subject)]

/**
 * Every subject a unit's grants name that the unit does not declare, in unit order. Each grant is
 * run with no features and with `features`, so a rule behind a feature branch is seen too.
 */
export function unitGrantScope(
  units: readonly CoreUnit[],
  declared: readonly DeclaredSubjects[],
  coreSubjects: readonly string[],
  features: readonly string[]
): UnitGrantScopeFinding[] {
  const ownerOf = new Map<string, string>()
  for (const subject of coreSubjects) ownerOf.set(subject, 'core')
  for (const unit of declared) {
    for (const subject of unit.subjects ?? []) ownerOf.set(subject, `unit:${unit.id}`)
  }
  const findings: UnitGrantScopeFinding[] = []
  const seen = new Set<string>()
  for (const unit of units) {
    const own = new Set(declared.find(d => d.id === unit.id)?.subjects ?? [])
    for (const [role, grant] of Object.entries(unit.grants ?? {})) {
      if (!grant) continue
      const record = (_action: unknown, subject: unknown) => {
        for (const s of asList(subject)) {
          if (own.has(s)) continue
          const key = `${unit.id}|${role}|${s}`
          if (seen.has(key)) continue
          seen.add(key)
          findings.push({ unit: unit.id, role, subject: s, owner: ownerOf.get(s) ?? 'none' })
        }
        return undefined as never
      }
      for (const featureSet of [[], features]) {
        const ctx: AbilityContext = {
          role: role === 'globalAdmin' ? null : (role as AbilityContext['role']),
          isGlobalAdmin: role === 'globalAdmin',
          features: featureSet,
        }
        grant(record as never, record as never, ctx)
      }
    }
  }
  return findings
}

/** One line per finding, for the log. */
export function describeUnitGrantScope(finding: UnitGrantScopeFinding): string {
  const whose =
    finding.owner === 'core'
      ? 'a core subject'
      : finding.owner === 'none'
        ? 'a subject no unit declares'
        : `${finding.owner.slice('unit:'.length)}'s subject`
  return (
    `unit "${finding.unit}" grants ${finding.role} on ${finding.subject}, ${whose}, not one of ` +
    'its own: a unit grants only on the subjects it declares (a later release refuses this)'
  )
}

/**
 * Refuse an app in which a unit grants an external role (`AddedRole.external`) anything on a core
 * subject, or on `all`: the kit gives an outside person none of those, and where a unit serves them
 * on a host of its own no fence stands behind the grant. `contractsMiddleware` asks it on the first
 * request, so no request is answered until the grant is gone.
 */
export function assertExternalGrants(
  units: readonly CoreUnit[],
  features: readonly string[]
): void {
  const matrix = roleMatrixIfAny(units)
  const external = matrix ? externalRoles(matrix) : []
  if (external.length === 0) return
  const problems = unitGrantScope(units, [], [...CORE_SUBJECTS, 'all'], features)
    .filter(finding => finding.owner === 'core' && external.includes(finding.role))
    .map(({ unit, role, subject }) => `unit "${unit}" grants ${role} on ${subject}`)
  if (problems.length > 0) {
    throw new Error(
      `external roles refused:\n  ${problems.join('\n  ')}\n` +
        "A unit grants an external role only on the subjects it declares itself, never on the kit's."
    )
  }
}
