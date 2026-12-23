/**
 * Every kit unit whose feature this deployment ships is in the app's `kitUnits`. The scaffold mounts
 * such a feature's routes and pages behind its flag alone (`/api/integrations`, `/api/mcp`), so
 * with the flag on and the unit's line missing from `apps/web/src/kit.ts` the feature works while
 * what its unit carries never runs: no revocation of a leaving member's connections and AI-client
 * grants, no job handlers, no scheduled tasks, no tools. `src/kit.ts` and `src/config.ts` are the
 * app's own, so `kit:upgrade` never adds a unit a release ships; it shows the kit's diff to them, and
 * this check fails until the line is carried over.
 *
 * An app that does not want a feature removes the unit's line AND turns the flag off in both tomls
 * (`FEATURES_DISABLED = "integrations"`): then nothing reaches its routes. There is no entry in
 * `kit-checks.ts` for this check, because a shipped feature without its unit is harm whatever the
 * reason.
 *
 * A kit check (the always tier): harm, it fails in every app.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { beforeAll, describe, expect, it } from 'vitest'
import { testHost } from '../../src/fixtures/entry-points'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'

/**
 * The kit units a shipped flag relies on: the flag, the line `kitUnits` needs, and a key of the
 * unit's config slice with the line `slices` needs. A kit unit joins when the scaffold mounts its
 * package's routes behind a flag.
 */
const FLAGGED_KIT_UNITS = [
  {
    unit: KIT_UNIT_IDS.integrations,
    flag: 'integrations',
    line: "`kitIntegrationsUnit` (import { kitIntegrationsUnit } from '@rocketflare/kit-integrations/unit')",
    configKey: 'INTEGRATIONS_RETENTION_DAYS',
    slice:
      "`integrationsConfig` (import { integrationsConfig } from '@rocketflare/kit-integrations/config')",
  },
  {
    unit: KIT_UNIT_IDS.mcp,
    flag: 'mcp',
    line: "`kitMcpUnit` (import { kitMcpUnit } from '@rocketflare/kit-mcp/unit')",
    configKey: 'MCP_CALL_RETENTION_DAYS',
    slice: "`mcpConfig` (import { mcpConfig } from '@rocketflare/kit-mcp/config')",
  },
] as const

const TOMLS = ['wrangler.toml', 'wrangler.staging.toml'] as const

/** The flags a toml's `FEATURES_DISABLED` names. */
function disabledIn(file: string): Set<string> {
  const toml = TOML.parse(readFileSync(path.join(WEB_ROOT, file), 'utf8')) as {
    vars?: { FEATURES_DISABLED?: unknown }
  }
  const raw = toml.vars?.FEATURES_DISABLED
  return new Set(
    (typeof raw === 'string' ? raw : '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  )
}

let unitIds = new Set<string>()
let configKeys = new Set<string>()
beforeAll(async () => {
  const app = await loadTestApp()
  unitIds = new Set(app.kit.units.map(u => u.id))
  configKeys = new Set(Object.keys(testHost.config(createTestEnv() as never)))
})

describe('kit units', () => {
  it('has the unit and its config slice of every kit feature the deployment ships', () => {
    const disabled = TOMLS.map(disabledIn)
    const problems: string[] = []
    for (const k of FLAGGED_KIT_UNITS) {
      const shippedIn = TOMLS.filter((_, i) => !disabled[i]?.has(k.flag))
      if (shippedIn.length === 0) continue
      const where = `(${shippedIn.join(', ')} ship${shippedIn.length === 1 ? 's' : ''} the \`${k.flag}\` flag)`
      if (!unitIds.has(k.unit)) {
        problems.push(
          `${k.unit} is not in the app's units ${where}: add ${k.line} to \`kitUnits\` in apps/web/src/kit.ts, ` +
            `or turn the feature off with FEATURES_DISABLED = "${k.flag}" in both tomls`
        )
      }
      if (!configKeys.has(k.configKey)) {
        problems.push(
          `${k.unit}'s config slice is not composed ${where}: add ${k.slice} to \`slices\` in apps/web/src/config.ts`
        )
      }
    }
    expect(
      problems,
      "Without its unit a shipped kit feature's routes work while its security hooks, jobs and " +
        'tasks never run.'
    ).toEqual([])
  })
})
