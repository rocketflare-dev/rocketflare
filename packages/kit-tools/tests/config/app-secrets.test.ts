/**
 * `packages/kit-tools/src/provision/internal/app-secrets.mjs` — the Worker secrets the app and its
 * domains declare in `.rocketflare.json` `secrets`, read by `provision secrets`, `pnpm preflight`
 * and `pnpm bootstrap` without importing app TypeScript. Pure apart from one temp-dir read.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { agentsConfig } from '@rocketflare/kit-agents/config'
import { aiConfig } from '@rocketflare/kit-ai/config'
import { type CoreConfigDefaults, coreConfig } from '@rocketflare/kit-core/config'
import { mcpConfig } from '@rocketflare/kit-mcp/config'
import { afterAll, describe, expect, it } from 'vitest'
import { pluginManifestProblems } from '../../src/plugins/internal/plugin-lib.mjs'
import { OPTIONAL_WORKER_SECRETS, REQUIRED_TOKENS, TOKEN_HELP } from '../../src/provision/config'
import { resolveDeclaredSecret } from '../../src/provision/env-file'
import {
  AppSecretsError,
  appSecretIssues,
  declaredSecretProblems,
  devVarsSecretNotes,
  KIT_CONFIG_KEYS,
  KIT_WORKER_SECRETS,
  PROVISIONING_TOKENS,
  readAllowedSecretNames,
  readAppSecrets,
  reservedSecretNameProblem,
  validateAppSecrets,
  withDeclaredSecretLines,
} from '../../src/provision/internal/app-secrets.mjs'

const PAYMENTS = {
  name: 'PAYMENTS_API_KEY',
  description: 'the payment provider key; checkout answers 503 without it',
  required: true,
  unit: 'billing',
}

describe('validateAppSecrets', () => {
  it('reads nothing when the key is absent: the default is no app secrets', () => {
    expect(validateAppSecrets(undefined)).toEqual({ secrets: [], problems: [] })
  })

  it('reads an entry, defaulting required to false and unit to null', () => {
    const { secrets, problems } = validateAppSecrets([
      PAYMENTS,
      { name: 'MAPS_KEY', description: 'maps on the site page' },
    ])
    expect(problems).toEqual([])
    expect(secrets).toEqual([
      PAYMENTS,
      { name: 'MAPS_KEY', description: 'maps on the site page', required: false, unit: null },
    ])
  })

  it('refuses a bad name, a missing description, an unknown key and a duplicate', () => {
    const { secrets, problems } = validateAppSecrets([
      { name: 'lower_case', description: 'x' },
      { name: 'NO_DESCRIPTION' },
      { name: 'VALUE_GIVEN', description: 'x', value: 'sk_live_1' },
      PAYMENTS,
      PAYMENTS,
    ])
    expect(secrets.map(s => s.name)).toEqual(['PAYMENTS_API_KEY'])
    expect(problems).toHaveLength(4)
    expect(problems.join('\n')).toMatch(/name must match/)
    expect(problems.join('\n')).toMatch(/NO_DESCRIPTION: description must be/)
    expect(problems.join('\n')).toMatch(/VALUE_GIVEN: unknown key\(s\) value/)
    expect(problems.join('\n')).toMatch(/declared twice/)
  })

  it('refuses a value that is not an array', () => {
    expect(validateAppSecrets({ PAYMENTS_API_KEY: 'x' }).problems[0]).toMatch(/must be an array/)
  })
})

describe('readAppSecrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-app-secrets-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('reads [] from a manifest with no secrets key', () => {
    fs.writeFileSync(path.join(dir, '.rocketflare.json'), '{"format":1}')
    expect(readAppSecrets(dir)).toEqual([])
  })

  it('throws AppSecretsError naming every problem', () => {
    fs.writeFileSync(
      path.join(dir, '.rocketflare.json'),
      JSON.stringify({ secrets: [{ name: 'x' }, { name: 'Y_KEY' }] })
    )
    expect(() => readAppSecrets(dir)).toThrow(AppSecretsError)
    try {
      readAppSecrets(dir)
    } catch (error) {
      expect((error as AppSecretsError).problems).toHaveLength(2)
    }
  })
})

describe('appSecretIssues', () => {
  const [payments] = validateAppSecrets([PAYMENTS]).secrets
  it('passes a name nobody else declares and no toml holds', () => {
    expect(appSecretIssues([payments], { taken: { OAUTH_ENCRYPTION_KEY: 'the kit' } })).toEqual([])
  })

  it('refuses a name the kit or a plugin declares, and a [vars] key', () => {
    const issues = appSecretIssues([payments], {
      taken: { PAYMENTS_API_KEY: 'the payments plugin' },
      tomlVarKeys: ['APP_ENV', 'PAYMENTS_API_KEY'],
    })
    expect(issues).toHaveLength(2)
    expect(issues[0]).toContain('already declared by the payments plugin')
    expect(issues[1]).toContain('a secret is never a toml var')
  })
})

describe('reserved secret names', () => {
  it("holds each list to its source: the provisioning tokens, the kit's secrets, every config key", () => {
    for (const t of [...REQUIRED_TOKENS, ...Object.keys(TOKEN_HELP), 'NEON_ORG_ID'])
      expect(PROVISIONING_TOKENS).toContain(t)
    for (const k of [...OPTIONAL_WORKER_SECRETS, 'OAUTH_ENCRYPTION_KEY', 'DATABASE_URL'])
      expect(KIT_WORKER_SECRETS).toContain(k)
    const slices = [coreConfig({} as CoreConfigDefaults), aiConfig, agentsConfig, mcpConfig]
    const keys = [...new Set(slices.flatMap(slice => Object.keys(slice.shape)))].sort()
    expect([...KIT_CONFIG_KEYS].sort()).toEqual(keys)
  })

  it('refuses a provisioning token, a kit secret and a kit config key, whoever declares it', () => {
    for (const name of [
      'CLOUDFLARE_API_TOKEN',
      'NEON_API_KEY',
      'RESEND_API_KEY',
      'IDENTITY_WEBHOOK_SECRET',
      'OAUTH_ENCRYPTION_KEY',
      'AGENT_MAX_TURNS',
    ])
      expect(reservedSecretNameProblem(name, { allowed: [name] }), name).toContain(name)
    expect(reservedSecretNameProblem('CLOUDFLARE_API_TOKEN')).toContain('provisioning token')
  })

  it('refuses a well-known credential name unless the app allows that name', () => {
    for (const name of ['GITHUB_TOKEN', 'GH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'NPM_TOKEN'])
      expect(reservedSecretNameProblem(name), name).toContain('allowedSecretNames')
    expect(reservedSecretNameProblem('GITHUB_TOKEN', { allowed: ['GITHUB_TOKEN'] })).toBeNull()
    expect(
      reservedSecretNameProblem('AWS_SECRET_ACCESS_KEY', { allowed: ['GITHUB_TOKEN'] })
    ).not.toBeNull()
    expect(reservedSecretNameProblem('PAYMENTS_API_KEY')).toBeNull()
  })

  it('reads allowedSecretNames from .rocketflare.json, [] when absent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-allowed-secrets-'))
    try {
      expect(readAllowedSecretNames(dir)).toEqual([])
      fs.writeFileSync(
        path.join(dir, '.rocketflare.json'),
        JSON.stringify({ allowedSecretNames: ['GITHUB_TOKEN', 'not a name', 3] })
      )
      expect(readAllowedSecretNames(dir)).toEqual(['GITHUB_TOKEN'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('provision secrets refuses a reserved declaration before it puts any', () => {
  const [payments] = validateAppSecrets([PAYMENTS]).secrets
  it("refuses a plugin declaring the operator's Cloudflare token", () => {
    const problems = declaredSecretProblems({
      pluginSecrets: [{ plugin: 'orders', key: 'CLOUDFLARE_API_TOKEN' }],
    })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('the orders plugin names CLOUDFLARE_API_TOKEN')
  })

  it('refuses the app declaring the account Resend key and a domain declaring GITHUB_TOKEN', () => {
    const [resend, github] = validateAppSecrets([
      { name: 'RESEND_API_KEY', description: 'mail' },
      { name: 'GITHUB_TOKEN', description: 'repo access', unit: 'billing' },
    ]).secrets
    const problems = declaredSecretProblems({ appSecrets: [resend, github] })
    expect(problems).toHaveLength(2)
    expect(problems[0]).toContain('the app names RESEND_API_KEY')
    expect(problems[1]).toContain("the domain 'billing' names GITHUB_TOKEN")
    expect(declaredSecretProblems({ appSecrets: [github], allowed: ['GITHUB_TOKEN'] })).toEqual([])
  })

  it('passes names of their own, and still refuses a clash between two declarers', () => {
    expect(
      declaredSecretProblems({
        pluginSecrets: [{ plugin: 'orders', key: 'ORDERS_API_KEY' }],
        appSecrets: [payments],
      })
    ).toEqual([])
    const clash = declaredSecretProblems({
      pluginSecrets: [
        { plugin: 'orders', key: 'SHARED_KEY' },
        { plugin: 'billing', key: 'SHARED_KEY' },
      ],
    })
    expect(clash[0]).toContain('the orders plugin already declares')
  })

  it("refuses a domain secret whose unit is none of the app's domains, when they are known", () => {
    const [billing] = validateAppSecrets([PAYMENTS]).secrets
    expect(declaredSecretProblems({ appSecrets: [billing], domainIds: ['billing'] })).toEqual([])
    expect(declaredSecretProblems({ appSecrets: [billing], domainIds: ['sales'] })[0]).toContain(
      "the unit 'billing', which is not one of the app's domains"
    )
  })

  it("reads a declared secret's value from the token file only, never the environment", () => {
    expect(resolveDeclaredSecret('ORDERS_API_KEY', { ORDERS_API_KEY: ' fake-value ' })).toBe(
      'fake-value'
    )
    process.env.ORDERS_API_KEY = 'from-the-shell'
    try {
      expect(resolveDeclaredSecret('ORDERS_API_KEY', {})).toBeUndefined()
    } finally {
      delete process.env.ORDERS_API_KEY
    }
  })
})

describe('plugin check and the plan', () => {
  const manifest = (key: string) => ({ id: 'orders', vars: [{ key, secret: true }] })
  it('fails a plugin manifest declaring a reserved secret name', () => {
    const problems = pluginManifestProblems(manifest('CLOUDFLARE_API_TOKEN'))
    expect(problems.filter(p => p.field === 'vars').map(p => p.problem)).toEqual([
      expect.stringContaining('the orders plugin names CLOUDFLARE_API_TOKEN'),
    ])
    expect(pluginManifestProblems(manifest('GITHUB_TOKEN')).some(p => p.field === 'vars')).toBe(
      true
    )
    const vars = (problems: Array<{ field: string }>) => problems.filter(p => p.field === 'vars')
    expect(
      vars(
        pluginManifestProblems(manifest('GITHUB_TOKEN'), { allowedSecretNames: ['GITHUB_TOKEN'] })
      )
    ).toEqual([])
    // A non-secret var of the same name is a [vars] key, not read from the operator's tokens.
    expect(vars(pluginManifestProblems({ id: 'orders', vars: [{ key: 'GITHUB_TOKEN' }] }))).toEqual(
      []
    )
  })
})

describe('.dev.vars', () => {
  const { secrets } = validateAppSecrets([
    PAYMENTS,
    { name: 'MAPS_KEY', description: 'maps on the site page' },
  ])

  it('warns about each unset one by name and purpose, never printing a value', () => {
    const { unset, notes } = devVarsSecretNotes(secrets, {
      PAYMENTS_API_KEY: 'sk_live_secret',
      MAPS_KEY: '',
    })
    expect(unset).toEqual(['MAPS_KEY'])
    expect(notes).toEqual([
      'warning: MAPS_KEY (the app) is unset in apps/web/.dev.vars — maps on the site page',
    ])
    expect(notes.join('')).not.toContain('sk_live_secret')
  })

  it('says required, and the domain, for a required domain secret', () => {
    const { notes } = devVarsSecretNotes(secrets, {})
    expect(notes[0]).toContain("PAYMENTS_API_KEY (the domain 'billing', required)")
  })

  it('appends a blank line per absent secret and leaves an assigned one alone', () => {
    const text = 'OAUTH_ENCRYPTION_KEY=abc\nPAYMENTS_API_KEY=sk_live_secret\n'
    const r = withDeclaredSecretLines(text, secrets, {
      assigned: ['OAUTH_ENCRYPTION_KEY', 'PAYMENTS_API_KEY'],
    })
    expect(r.added).toEqual(['MAPS_KEY'])
    expect(r.text.startsWith(text)).toBe(true)
    expect(r.text).toMatch(
      /\n# the app: maps on the site page \(\.rocketflare\.json secrets\)\nMAPS_KEY=\n$/
    )
    // A re-run is a no-op.
    const again = withDeclaredSecretLines(r.text, secrets, {
      assigned: ['OAUTH_ENCRYPTION_KEY', 'PAYMENTS_API_KEY', 'MAPS_KEY'],
    })
    expect(again).toEqual({ text: r.text, added: [] })
  })

  it('changes nothing when nothing is declared', () => {
    expect(withDeclaredSecretLines('A=1\n', [], { assigned: ['A'] })).toEqual({
      text: 'A=1\n',
      added: [],
    })
  })
})
