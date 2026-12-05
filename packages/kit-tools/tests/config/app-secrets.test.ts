/**
 * `packages/kit-tools/src/provision/internal/app-secrets.mjs` — the Worker secrets the app and its
 * domains declare in `.rocketflare.json` `secrets`, read by `provision secrets`, `pnpm preflight`
 * and `pnpm bootstrap` without importing app TypeScript. Pure apart from one temp-dir read.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  AppSecretsError,
  appSecretIssues,
  devVarsSecretNotes,
  readAppSecrets,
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
