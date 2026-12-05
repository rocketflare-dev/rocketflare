/**
 * The Worker secrets this app and its domains declare in `.rocketflare.json` `secrets` — what
 * `pnpm provision secrets <env>` offers, `pnpm bootstrap` adds blank to `.dev.vars` and
 * `pnpm preflight` checks. The declaration parses, no name is one an installed plugin already
 * declares, none is a `[vars]` key of either toml (a secret never goes in a toml), and a `unit`
 * names one of the app's domains. An app that declares none passes trivially.
 */
import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { installedPlugins } from '@rocketflare/kit-testkit/fixtures/plugins'
import {
  appSecretIssues,
  readAppSecrets,
} from '@rocketflare/kit-tools/provision/internal/app-secrets'
import { describe, expect, it } from 'vitest'
import { APP_DOMAINS } from '@/app'

const WEB_DIR = path.resolve(__dirname, '../..')
const REPO_ROOT = path.resolve(WEB_DIR, '../..')

const varKeys = (file: string): string[] => {
  const doc = TOML.parse(fs.readFileSync(path.join(WEB_DIR, file), 'utf8')) as {
    vars?: Record<string, unknown>
  }
  return Object.keys(doc.vars ?? {})
}

describe('.rocketflare.json secrets', () => {
  // Throws, naming each malformed entry, when the declaration does not parse.
  const secrets = readAppSecrets(REPO_ROOT)

  it('collides with no plugin secret and no [vars] key', () => {
    const taken: Record<string, string> = {}
    for (const plugin of installedPlugins(REPO_ROOT))
      for (const v of plugin.vars) if (v.secret) taken[v.key] = `the ${plugin.id} plugin`
    const issues = appSecretIssues(secrets, {
      taken,
      tomlVarKeys: [...varKeys('wrangler.toml'), ...varKeys('wrangler.staging.toml')],
    })
    expect(issues).toEqual([])
  })

  it("names one of the app's domains in each `unit`", () => {
    const domains = new Set(APP_DOMAINS.map(d => d.id))
    const unknown = secrets.filter(s => s.unit && !domains.has(s.unit)).map(s => s.unit)
    expect(unknown, 'a `unit` must be an id in apps/web/src/app.ts').toEqual([])
  })
})
