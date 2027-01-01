/**
 * The cross-tenant allow-list: no source file queries a tenant table from inside a function that
 * never names a tenant, beyond the files listed with a reason. The scanner, what it proves and its
 * limit are kit-tools' (`checks/unscoped`); the tables come from the app's schema (`testApp()`).
 *
 * A kit check (the always tier): harm, it fails in every app. The exceptions are the kit's
 * (`CORE_UNSCOPED_ALLOWLIST`), each composed unit's (a plugin's or a domain's `unscopedAllowlist`) and the
 * app's own: `apps/web/src/kit-checks.ts`, `unscopedAllowlist`, a path relative to `apps/web` →
 * why. An app's entry that excuses nothing fails; a kit or unit entry that does is a warning in
 * an app (the kit's own list fails in the kit).
 */
import path from 'node:path'
import {
  CORE_UNSCOPED_ALLOWLIST,
  tenantQueries,
  tenantTableNames,
  unitAllowlists,
} from '@rocketflare/kit-tools/checks/unscoped'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  exemptionHint,
  kitCheckInput,
  kitChoice,
  unusedEntries,
} from '../../src/fixtures/kit-checks'
import { sourceFiles, WEB_ROOT } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'
import { scanTimeout } from '../../src/setup/latency'

/** A repo-relative path as `sourceFiles` lists it: relative to `apps/web`. */
const webRelative = (repoRelative: string) =>
  path
    .relative(WEB_ROOT, path.join(WEB_ROOT, '../..', repoRelative))
    .split(path.sep)
    .join('/')

/** The kit's and the composed units' (plugins' and domains') exceptions, keyed relative to `apps/web`. */
let given: Record<string, string> = {}
/** The app's own (`kit-checks.ts`). */
let own: Readonly<Record<string, string>> = {}
let tables = new Set<string>()
/** Every tenant query of the sources: one scan, read by two tests. */
let scanned: ReturnType<typeof tenantQueries> | undefined
const allQueries = () => {
  scanned ??= tenantQueries(tables, sourceFiles(), WEB_ROOT)
  return scanned
}

beforeAll(async () => {
  const app = await loadTestApp()
  tables = tenantTableNames(app.schema as unknown as Record<string, unknown>)
  own = await kitCheckInput('unscopedAllowlist')
  given = {
    ...Object.fromEntries(
      Object.entries(CORE_UNSCOPED_ALLOWLIST).map(([key, why]) => [
        webRelative(kitFile(key, { repoRoot: path.resolve(WEB_ROOT, '../..') })),
        why,
      ])
    ),
    // Every composed unit's: a plugin's and an app domain's alike.
    ...unitAllowlists(app.kit.units),
  }
})

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(sourceFiles().length, process.env)

describe('cross-tenant query allow-list', () => {
  it('finds the tenant tables from the schema, not a hand-kept list', () => {
    expect(tables).toContain('activityEvents')
    expect(tables).toContain('files')
    // `users` is global — a person belongs to many tenants — so it must NOT be in here.
    expect(tables).not.toContain('users')
  })

  it(
    'examines the tenant queries of the app and of every kit package',
    () => {
      // A scan that lost a package after a move would pass with its queries out of sight.
      const queries = allQueries()
      for (const id of ['kit-core', 'kit-ai', 'kit-agents', 'kit-mcp']) {
        expect(
          queries.filter(q => q.file.startsWith(`../../packages/${id}/src/`)).length,
          id
        ).toBeGreaterThan(0)
      }
    },
    SCAN
  )

  it(
    'reads real source: every allow-listed file exists, its path relative to apps/web',
    () => {
      const all = new Set(sourceFiles())
      const missing = (list: Readonly<Record<string, string>>) =>
        Object.keys(list).filter(file => !all.has(file))
      expect(missing(own), 'kit-checks.ts unscopedAllowlist: not a source file').toEqual([])
      expect(
        kitChoice(
          'unscoped-allowlist',
          missing(given).map(
            f => `${f} (allow-listed by the kit, a plugin or a domain) is not a source file`
          )
        )
      ).toEqual([])
    },
    SCAN
  )

  it(
    'only the allow-listed files query a tenant table without naming the tenant',
    () => {
      const findings = allQueries().filter(f => !f.scoped)
      const offenders = [...new Set(findings.map(f => f.file))].sort()
      const allowed = { ...given, ...own }

      // The message is the point of this test: it has to say what to do about a new entry.
      const unlisted = findings.filter(f => !(f.file in allowed))
      const detail = unlisted
        .map(f => `  ${f.file}:${f.line} queries ${f.table} with no tenant predicate`)
        .join('\n')
      expect(
        [...new Set(unlisted.map(f => f.file))],
        `A query on a tenant table must filter by tenantId from the auth context.\n${detail}\n` +
          'If it is genuinely cross-tenant, that is a design decision. ' +
          exemptionHint('unscopedAllowlist', unlisted[0]?.file ?? '<file>') +
          ' (In a plugin or a domain: its own unscopedAllowlist.)'
      ).toEqual([])

      // The other direction: an entry that no longer needs to be here is removed, so the list
      // stays a true statement about the code rather than a historical one.
      expect(
        unusedEntries(own, offenders),
        'kit-checks.ts unscopedAllowlist: these files no longer query a tenant table unscoped — drop them'
      ).toEqual([])
      expect(
        kitChoice(
          'unscoped-allowlist',
          unusedEntries(given, offenders).map(
            f =>
              `${f}: allow-listed by the kit, a plugin or a domain, but no longer queries unscoped`
          )
        )
      ).toEqual([])
    },
    SCAN
  )
})
