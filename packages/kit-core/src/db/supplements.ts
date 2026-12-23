/**
 * SQL supplements: database objects a drizzle table definition cannot declare (a function, a
 * trigger, a view, an extension, a grant, or a constraint whose target is a higher package's
 * table). drizzle-kit never generates them and never notices one missing, so the unit that owns
 * one declares it here and `pnpm db:migrate` applies it after the migrations, on every run
 * (`@rocketflare/kit-tools/database/migrate`).
 *
 * **Where a declaration lives.** In the unit's schema slice, exported beside its tables: the
 * migrator collects every declaration the app's schema barrel (`apps/web/src/db/schema/index.ts`)
 * exports, so a copy that drops a unit's schema line drops its supplements with its tables. The
 * export's name must be unique in the barrel (`<UNIT>_SQL_SUPPLEMENTS`), as a table's is.
 *
 * **What an author must write.** Each `sql` is ONE statement that is safe to run on every migrate:
 * - running it on a database that already holds its object changes nothing (`CREATE OR REPLACE
 *   FUNCTION | VIEW | TRIGGER`, `CREATE EXTENSION IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`,
 *   `GRANT`, or a `DO` block that checks the catalogue first, as a constraint needs);
 * - changing it in a later release changes the object it makes: `CREATE OR REPLACE` does that; a
 *   kind with no `OR REPLACE` (a constraint, an index) takes a new name, and the supplement drops
 *   the old name with `IF EXISTS`;
 * - it runs inside one transaction with the others, so never `CONCURRENTLY`, `VACUUM` or anything
 *   else Postgres refuses in a transaction;
 * - it may rely on every table (the migrations ran first) and on the supplements of units before
 *   it in `KIT_UNIT_ORDER`'s order, never on a later one's;
 * - it runs as the migration owner (`DATABASE_URL`'s user), like the migrations: what it creates
 *   is the owner's, and the app role reaches a table, view or sequence through `db:migrate`'s
 *   grants phase, which runs after it. A function is executable by every role unless it revokes
 *   that; never `SECURITY DEFINER` over a tenant table, since the owner bypasses row-level
 *   security. A policy names the role through `APP_ROLE` (`./internal/rls`), never a literal.
 *
 * Removing a supplement from a release leaves its object in every database that ran it, as a
 * removed table's DDL would if nobody wrote the drop: a release that retires one replaces it with
 * a supplement that drops the object (`DROP … IF EXISTS`), kept for as long as older databases may
 * still hold it.
 */
import { KIT_UNIT_IDS } from '../units/internal/kit-unit-ids'

export interface SqlSupplement {
  /** Stable within its unit; reported, with the unit, when the statement fails. */
  readonly name: string
  /** One idempotent statement (above). */
  readonly sql: string
}

/** One unit's supplements, in the order they run. Built by `sqlSupplements`. */
export interface SqlSupplements {
  readonly [SQL_SUPPLEMENTS]: true
  /** The declaring unit's id (`KIT_UNIT_IDS` for the kit's). */
  readonly unit: string
  readonly supplements: readonly SqlSupplement[]
}

/** The brand the migrator recognises a declaration by among the schema barrel's exports. */
export const SQL_SUPPLEMENTS: unique symbol = Symbol.for('rocketflare.sqlSupplements')

/** A unit's supplements, branded so the migrator finds them in the composed schema. */
export function sqlSupplements(
  unit: string,
  supplements: readonly SqlSupplement[]
): SqlSupplements {
  return Object.freeze({ [SQL_SUPPLEMENTS]: true as const, unit, supplements })
}

/** A supplement as the migrator runs it: the unit it came from, its name and its statement. */
export interface ComposedSqlSupplement extends SqlSupplement {
  readonly unit: string
}

function isDeclaration(value: unknown): value is SqlSupplements {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Partial<SqlSupplements>)[SQL_SUPPLEMENTS] === true
  )
}

/** The kit's units in the order the kit composes them (`src/kit.ts`), lowest package first. */
export const KIT_UNIT_ORDER: readonly string[] = Object.values(KIT_UNIT_IDS)

/**
 * Every supplement a composed schema module exports, in run order: the kit's units in
 * `KIT_UNIT_ORDER`, then every other unit by id; within a unit, as declared. Throws on a unit
 * declared twice, or a name used twice in a unit, an empty name or an empty statement.
 */
export function composedSqlSupplements(
  schema: Readonly<Record<string, unknown>>
): ComposedSqlSupplement[] {
  const byUnit = new Map<string, SqlSupplements>()
  for (const [exportName, value] of Object.entries(schema)) {
    if (!isDeclaration(value)) continue
    if (byUnit.has(value.unit)) {
      throw new Error(
        `SQL supplements: unit '${value.unit}' is declared twice in the schema (one is '${exportName}')`
      )
    }
    byUnit.set(value.unit, value)
  }
  const rank = (unit: string) => {
    const at = KIT_UNIT_ORDER.indexOf(unit)
    return at === -1 ? KIT_UNIT_ORDER.length : at
  }
  const units = [...byUnit.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const out: ComposedSqlSupplement[] = []
  for (const unit of units) {
    const seen = new Set<string>()
    for (const { name, sql } of byUnit.get(unit)?.supplements ?? []) {
      if (!name || !sql.trim()) {
        throw new Error(`SQL supplements: unit '${unit}' has a supplement with no name or no sql`)
      }
      if (seen.has(name)) {
        throw new Error(`SQL supplements: unit '${unit}' names '${name}' twice`)
      }
      seen.add(name)
      out.push({ unit, name, sql })
    }
  }
  return out
}
