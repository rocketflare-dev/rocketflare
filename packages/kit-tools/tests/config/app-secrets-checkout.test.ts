/**
 * This checkout's `.rocketflare.json` `secrets` (and `allowedSecretNames`), held as
 * `pnpm provision secrets <env>` holds them before it puts any (`declaredSecretProblems`): the
 * declaration parses, no name is reserved, none is one an installed plugin already declares, none
 * is a `[vars]` key of either toml (a secret never goes in a toml), and each `unit` names one of
 * the app's domains. A checkout that declares none passes trivially. (A kit package's test: in an
 * app, `provision secrets`, `pnpm bootstrap` and `pnpm preflight` read the same declaration.)
 */
import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { installedPlugins } from '@rocketflare/kit-testkit/fixtures/plugins'
import { describe, expect, it } from 'vitest'
import { appDomainIds } from '../../src/plugins/internal/units.mjs'
import {
  declaredSecretProblems,
  readAllowedSecretNames,
  readAppSecrets,
} from '../../src/provision/internal/app-secrets.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const WEB_DIR = path.join(REPO_ROOT, 'apps/web')

const varKeys = (file: string): string[] => {
  const doc = TOML.parse(fs.readFileSync(path.join(WEB_DIR, file), 'utf8')) as {
    vars?: Record<string, unknown>
  }
  return Object.keys(doc.vars ?? {})
}

describe("this checkout's declared secrets", () => {
  it('stand together as provision secrets reads them', () => {
    // Throws, naming each malformed entry, when the declaration does not parse.
    const appSecrets = readAppSecrets(REPO_ROOT)
    const pluginSecrets = installedPlugins(REPO_ROOT).flatMap(p =>
      p.vars.filter(v => v.secret).map(v => ({ plugin: p.id, key: v.key }))
    )
    expect(
      declaredSecretProblems({
        pluginSecrets,
        appSecrets,
        tomlVarKeys: [...varKeys('wrangler.toml'), ...varKeys('wrangler.staging.toml')],
        allowed: readAllowedSecretNames(REPO_ROOT),
        domainIds: appDomainIds(REPO_ROOT),
      })
    ).toEqual([])
  })
})
