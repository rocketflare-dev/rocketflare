/**
 * The Worker's module registry is chosen, never switched by a date (CONCEPTS §10, "Worker
 * startup"). From `compatibility_date` 2026-11-17 the new module registry is the default: it
 * compiles a module when it is first imported, where the legacy one compiles every module at
 * startup. Measured on Cloudflare, the new one was slower for the kit's builds, so moving the
 * date past 2026-11-17 would change startup time without anyone deciding it. From that date one
 * of the two flags must be set in both tomls: `new_module_registry` once `pnpm startup --cloud`
 * shows it no slower under both registries, else `legacy_module_registry`.
 *
 * A kit check (the always tier), and an opinion: the registry is the app's to choose, so in an app
 * a date-chosen registry is a `⚠ [kit-check] module-registry` line; the kit fails on it.
 */
import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { describe, expect, it } from 'vitest'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { WEB_ROOT as WEB_DIR } from '../../src/fixtures/source-files'

const NEW_REGISTRY_DATE = '2026-11-17'
const FLAGS = ['new_module_registry', 'legacy_module_registry']

/** Why a toml's compatibility settings leave the registry to the date, or null. */
function registryProblem(file: string, toml: Record<string, unknown>): string | null {
  const date = String(toml.compatibility_date ?? '')
  const flags = (toml.compatibility_flags as string[] | undefined) ?? []
  if (date < NEW_REGISTRY_DATE) return null
  if (flags.some(f => FLAGS.includes(f))) return null
  return `${file}: compatibility_date ${date} selects the new module registry by date alone — set new_module_registry (after pnpm startup --cloud under both registries) or legacy_module_registry in compatibility_flags (CONCEPTS §10, "Worker startup")`
}

describe('module registry', () => {
  it('neither toml leaves the registry to its compatibility date', () => {
    const problems = ['wrangler.toml', 'wrangler.staging.toml']
      .map(file =>
        registryProblem(
          file,
          TOML.parse(fs.readFileSync(path.join(WEB_DIR, file), 'utf8')) as Record<string, unknown>
        )
      )
      .filter((p): p is string => p !== null)
    expect(kitChoice('module-registry', problems)).toEqual([])
  })

  it('the rule: a date from 2026-11-17 needs one of the flags', () => {
    expect(registryProblem('t', { compatibility_date: '2026-06-01' })).toBeNull()
    expect(registryProblem('t', { compatibility_date: '2026-11-16' })).toBeNull()
    expect(registryProblem('t', { compatibility_date: '2026-11-17' })).toMatch(
      /new_module_registry/
    )
    expect(
      registryProblem('t', {
        compatibility_date: '2027-01-01',
        compatibility_flags: ['nodejs_compat'],
      })
    ).toMatch(/by date alone/)
    for (const flag of FLAGS) {
      expect(
        registryProblem('t', { compatibility_date: '2027-01-01', compatibility_flags: [flag] })
      ).toBeNull()
    }
  })
})
