/**
 * The knowledge entity type registry: the app's own types (`./entity-types.ts`) plus every
 * governed unit's `knowledgeEntityTypes`, validated once per unit list.
 *
 * **A function of the list its caller holds** (`unitsOf(c)`, a job's or a tool's `units`) —
 * never a read of the barrels, and never at import. Memoised per list, so the app's one list
 * composes once.
 *
 * The rules, each a test in `tests/config/knowledge-entity-types.test.ts`:
 * - **Namespacing.** A plugin's types are `<plugin id>.<name>`; an app's are bare (no dot). So an
 *   app type never collides with a plugin's, and a plugin's never with another plugin's.
 * - **Shape.** Every declaration passes `entityTypeSchema` — snake_case fact keys, at least one,
 *   and a facts object that renders as JSON schema (the extraction prompt shows it to the model).
 * - **Table.** A registration with a table names only that table's columns, the table has a
 *   `tenantId`, and the default resolver has a `labelColumn` (`registrationTableIssues`).
 * - **No duplicates** across the whole set.
 * - **Refs resolve.** A key that names another type (`refs`) names a registered one.
 * A violation throws: a type that silently failed to register would extract nothing, unnoticed.
 */
import { entityTypeSchema } from '@rocketflare/shared/ai/knowledge-facts'
import { type CoreUnit, isGovernedUnit } from '../../units'
import { APP_ENTITY_TYPES } from './entity-types'
import { registrationTableIssues } from './resolve'
import type { EntityTypeRegistration } from './types'

/** Who contributed a list: the app (`null`) or the plugin with this id. */
export interface EntityTypeSource {
  owner: string | null
  types: readonly EntityTypeRegistration[]
}

/** Every problem with a set of contributions — `[]` when it composes. Pure; the tests' seam. */
export function entityTypeIssues(sources: readonly EntityTypeSource[]): string[] {
  const issues: string[] = []
  const seen = new Map<string, string>()
  for (const { owner, types } of sources) {
    const who = owner === null ? 'the app' : `plugin ${owner}`
    for (const reg of types) {
      const parsed = entityTypeSchema.safeParse(reg)
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const at = issue.path.length > 0 ? ` (${issue.path.join('.')})` : ''
          issues.push(`${who}: entity type ${String(reg.type)}${at}: ${issue.message}`)
        }
      }
      if (owner === null && reg.type.includes('.')) {
        issues.push(`the app: entity type ${reg.type} has a dot — an app type is a bare name`)
      }
      if (owner !== null && !reg.type.startsWith(`${owner}.`)) {
        issues.push(`plugin ${owner}: entity type ${reg.type} must start with "${owner}."`)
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
    const who = owner === null ? 'the app' : `plugin ${owner}`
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
 * what it returns between cases; nothing validates it. `tests/api-setup.ts` resets it after every
 * file. Nothing in `src/` calls it.
 */
export function overrideKnowledgeEntityTypesForTests(
  fn: KnowledgeEntityTypesOverride | null
): void {
  typesOverride = fn
}

/**
 * The app's entity types plus every governed unit's, validated. Empty in the bare kit. A kit unit
 * registers none and is never read.
 */
export function knowledgeEntityTypes(
  units: readonly EntityTypeUnit[]
): readonly EntityTypeRegistration[] {
  if (typesOverride) return typesOverride()
  let composed = memo.get(units)
  if (!composed) {
    composed = composeEntityTypes([
      { owner: null, types: APP_ENTITY_TYPES },
      ...units
        .filter(isGovernedUnit)
        .map(unit => ({ owner: unit.id, types: unit.knowledgeEntityTypes ?? [] })),
    ])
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
