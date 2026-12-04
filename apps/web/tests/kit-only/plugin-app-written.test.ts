/**
 * The plugin API's members the APP writes cannot grow, and each has a form in a kit package.
 *
 * A plugin becomes a sealed package that imports kit packages and nothing of the app, so a member
 * of a declared plugin entry defined in an app file (`apps/web/src/plugins/api/*.ts`, or a module
 * of `packages/shared` the app composes) is one a sealed plugin cannot call. Every such member is
 * listed in `APP_WRITTEN_MEMBERS` (`@rocketflare/kit-tools/plugins/internal/surface`), which is
 * what `pnpm plugin check` warns from, with the kit-package form that replaces it. This test holds
 * that list to the entries as they are: a new app-written member fails until it has a form (and
 * the list a line), a form that does not resolve to a public kit-package export fails, and a
 * member with a form must be tagged `@deprecated` (so the plugin ledger and `docs/plugin-api.md`
 * say so too). Pins the kit's own entries, so kit-only.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  APP_WRITTEN_MEMBERS,
  LEDGER_ENTRIES,
  PLUGIN_LEDGER_FILE,
  resolveSpecifier,
} from '@rocketflare/kit-tools/plugins/internal/surface'
import { describe, expect, it } from 'vitest'
import { createExportReader } from '../../../../packages/kit-tools/src/repository/module-exports.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const reader = createExportReader({ repoRoot: REPO_ROOT, resolve: resolveSpecifier })

/** `entry#name` of every member of a declared entry whose declaration is not in a kit package. */
function appWrittenMembers(): string[] {
  const out: string[] = []
  for (const entry of LEDGER_ENTRIES) {
    for (const member of reader.exportsOf(entry.file)) {
      if (member.kind === 'external' || member.file.startsWith('packages/kit-')) continue
      out.push(`${entry.import}#${member.name}`)
    }
  }
  return out.sort()
}

/** The package's `exports` subpaths, as `@rocketflare/<id>/<subpath>`. */
function publicSubpaths(packageId: string): Set<string> {
  const pkg = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'packages', packageId, 'package.json'), 'utf8')
  ) as { exports: Record<string, string> }
  return new Set(
    Object.keys(pkg.exports)
      .filter(key => !key.includes('/internal/'))
      .map(key => `@rocketflare/${packageId}/${key.replace(/^\.\//, '')}`)
  )
}

describe('the app-written members of the plugin API', () => {
  it('are exactly the listed ones: a new one needs a kit-package form first', () => {
    expect(appWrittenMembers()).toEqual(Object.keys(APP_WRITTEN_MEMBERS).sort())
  })

  it('each name a form that is a public export of a kit package', () => {
    const problems: string[] = []
    for (const [key, member] of Object.entries(APP_WRITTEN_MEMBERS)) {
      if (!member.form) {
        if (!member.reason) problems.push(`${key}: no form and no reason`)
        continue
      }
      const [specifier, name] = member.form.split('#')
      const packageId = /^@rocketflare\/(kit-[a-z-]+)\//.exec(specifier)?.[1]
      if (!packageId || !publicSubpaths(packageId).has(specifier)) {
        problems.push(`${key}: ${specifier} is not a public kit-package subpath`)
        continue
      }
      const modulePath = resolveSpecifier('apps/web/src/plugins/api/index.ts', specifier)
      const found = modulePath
        ? reader.exportsOf(`${modulePath}.ts`).find(m => m.name === name)
        : undefined
      if (!found) problems.push(`${key}: ${specifier} exports no ${name}`)
      else if (!found.file.startsWith('packages/kit-'))
        problems.push(`${key}: ${name} is declared in ${found.file}, not a kit package`)
    }
    expect(problems).toEqual([])
  })

  it('each with a form is deprecated, and the one without is not', () => {
    const ledger = JSON.parse(readFileSync(path.join(REPO_ROOT, PLUGIN_LEDGER_FILE), 'utf8')) as {
      rows: Record<string, { deprecated?: unknown }>
    }
    const wrong = Object.entries(APP_WRITTEN_MEMBERS)
      .filter(([key, member]) => Boolean(ledger.rows[key]?.deprecated) !== Boolean(member.form))
      .map(([key]) => key)
    expect(wrong).toEqual([])
  })
})
