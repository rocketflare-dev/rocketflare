/**
 * The knowledge entity type registry: every governed unit's `knowledgeEntityTypes` (the app's
 * domains and the installed plugins), validated once per unit list. An app registers its types in
 * a domain; there is no list of bare app types.
 *
 * **A function of the list its caller holds** (`unitsOf(c)`, a job's or a tool's `units`) —
 * never a read of the barrels, and never at import. Memoised per list, so the app's one list
 * composes once.
 *
 * The rules, each a test in `tests/config/knowledge-entity-types.test.ts`:
 * - **Namespacing.** A unit's types are `<unit id>.<name>`, and a bare name is refused. So one
 *   unit's type never collides with another's.
 * - **Shape.** Every declaration passes `entityTypeSchema` — snake_case fact keys, at least one,
 *   and a facts object that renders as JSON schema (the extraction prompt shows it to the model).
 * - **Table.** A registration with a table names only that table's columns, the table has a
 *   `tenantId`, and the default resolver has a `labelColumn` (`registrationTableIssues`).
 * - **No duplicates** across the whole set.
 * - **Refs resolve.** A key that names another type (`refs`) names a registered one.
 * A violation throws: a type that silently failed to register would extract nothing, unnoticed.
 */
import { entityTypeSchema } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { type CoreUnit, isGovernedUnit } from '@rocketflare/kit-core/units/units'
import type { EntityTypeRegistration } from '../types'
import { registrationTableIssues } from './resolve'

/** Who contributed a list: the domain or plugin with this id. */
export interface EntityTypeSource {
  owner: string
  types: readonly EntityTypeRegistration[]
}

/** Every problem with a set of contributions — `[]` when it composes. Pure; the tests' seam. */
export function entityTypeIssues(sources: readonly EntityTypeSource[]): string[] {
  const issues: string[] = []
  const seen = new Map<string, string>()
  for (const { owner, types } of sources) {
    const who = `unit ${owner}`
    for (const reg of types) {
      const parsed = entityTypeSchema.safeParse(reg)
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const at = issue.path.length > 0 ? ` (${issue.path.join('.')})` : ''
          issues.push(`${who}: entity type ${String(reg.type)}${at}: ${issue.message}`)
        }
      }
      if (!reg.type.startsWith(`${owner}.`)) {
        issues.push(`${who}: entity type ${reg.type} must start with "${owner}."`)
      }
      for (const issue of registrationTableIssues(reg)) {
        issues.push(`${who}: entity type ${reg.type}: ${issue}`)
      }
      const first = seen.get(reg.type)
      if (first !== undefined) {
        issues.push(`entity type ${reg.type} is registered by both ${first} and ${who}`)
      } else {
        seen.set(reg.type, who)
      }
    }
  }
  for (const { owner, types } of sources) {
    const who = `unit ${owner}`
    for (const reg of types) {
      for (const [key, target] of Object.entries(reg.refs ?? {})) {
        if (target && !seen.has(target)) {
          issues.push(
            `${who}: entity type ${reg.type}: ${key} names ${target}, which is not registered`
          )
        }
      }
    }
  }
  return issues
}

/** Compose and validate; throws with every issue at once. */
export function composeEntityTypes(
  sources: readonly EntityTypeSource[]
): readonly EntityTypeRegistration[] {
  const issues = entityTypeIssues(sources)
  if (issues.length > 0) {
    throw new Error(`knowledge entity types do not compose:\n- ${issues.join('\n- ')}`)
  }
  return sources.flatMap(s => s.types)
}

/** What the registry reads from a unit: the entity types it registers. */
export interface EntityTypeUnit extends CoreUnit {
  readonly knowledgeEntityTypes?: readonly EntityTypeRegistration[]
}

const memo = new WeakMap<readonly EntityTypeUnit[], readonly EntityTypeRegistration[]>()

/** What a test answers `knowledgeEntityTypes` with (`overrideKnowledgeEntityTypesForTests`). */
export type KnowledgeEntityTypesOverride = () => readonly EntityTypeRegistration[]

let typesOverride: KnowledgeEntityTypesOverride | null = null

/**
 * **Tests only.** Answers `knowledgeEntityTypes` (and so `knowledgeEntityType`) from `fn` until it
 * is reset with `null`, so a test can register fixture types without `vi.mock` and its file can
 * share the `api` project's module registry. `fn` is called on every read, so a test may change
 * what it returns between cases; nothing validates it. `packages/kit-testkit/src/setup/api-setup.ts` resets it after every
 * file. Nothing in `src/` calls it.
 */
export function overrideKnowledgeEntityTypesForTests(
  fn: KnowledgeEntityTypesOverride | null
): void {
  typesOverride = fn
}

/**
 * Every governed unit's entity types, validated. Empty in the bare kit. A kit unit registers none
 * and is never read.
 */
export function knowledgeEntityTypes(
  units: readonly EntityTypeUnit[]
): readonly EntityTypeRegistration[] {
  if (typesOverride) return typesOverride()
  let composed = memo.get(units)
  if (!composed) {
    composed = composeEntityTypes(
      units
        .filter(isGovernedUnit)
        .map(unit => ({ owner: unit.id, types: unit.knowledgeEntityTypes ?? [] }))
    )
    memo.set(units, composed)
  }
  return composed
}

/** One registered type by name, or undefined. */
export function knowledgeEntityType(
  units: readonly EntityTypeUnit[],
  type: string
): EntityTypeRegistration | undefined {
  return knowledgeEntityTypes(units).find(t => t.type === type)
}

/**
 * Who reads a type's rows: the units they may open (`AccessScope.domains` — the access mode, their
 * grants and the kill switch), or, with none listed, a maintenance scope (`bypass`) that opens
 * every unit; any other scope opens none, as its documents read `core` only.
 */
export interface EntityTypeReader {
  readonly bypass: boolean
  readonly domains?: readonly string[]
}

/**
 * The governed unit that registers each type in `units`, by type. Read from the list each call (a
 * handful of units), so it always names the units the caller holds now.
 */
function ownersOf(units: readonly EntityTypeUnit[]): ReadonlyMap<string, string> {
  return new Map(
    units
      .filter(isGovernedUnit)
      .flatMap(unit => (unit.knowledgeEntityTypes ?? []).map(t => [t.type, unit.id] as const))
  )
}

/**
 * The registered types whose rows `reader` may reach: those of a unit they may open. A type of a
 * unit closed to them (restricted, or turned off) is left out, so its table is never searched,
 * resolved or labelled for them. A type no unit in `units` declares (a test's own registry) stays.
 */
export function openEntityTypes(
  units: readonly EntityTypeUnit[],
  reader: EntityTypeReader
): readonly EntityTypeRegistration[] {
  const all = knowledgeEntityTypes(units)
  const byType = ownersOf(units)
  const opens = (unit: string) => (reader.domains ? reader.domains.includes(unit) : reader.bypass)
  return all.filter(t => {
    const owner = byType.get(t.type)
    return owner === undefined || opens(owner)
  })
}

/** One registered type by name when `reader` may open its unit, else undefined. */
export function openEntityType(
  units: readonly EntityTypeUnit[],
  reader: EntityTypeReader,
  type: string
): EntityTypeRegistration | undefined {
  return openEntityTypes(units, reader).find(t => t.type === type)
}
