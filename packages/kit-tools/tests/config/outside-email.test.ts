import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkoutEmailWarnings,
  declaresExternalRole,
  externalEmailWarnings,
  tomlStrings,
} from '../../src/setup/outside-email.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('what preflight says of outside people and ALLOWED_EMAIL_DOMAINS', () => {
  it('declaresExternalRole reads a role, and not a comment about one', () => {
    const role = "  [MEMBER]: { label: 'Partner', like: 'member', external: true },"
    expect(declaresExternalRole(`const roles = {\n${role}\n}`)).toBe(true)
    expect(declaresExternalRole('/**\n * `external: true` is for outside people\n */')).toBe(false)
    expect(declaresExternalRole('external: trueish')).toBe(false)
  })

  it('externalEmailWarnings names the file, the host and the exact setting', () => {
    const toml = (text: string) => tomlStrings(`[vars]\n${text}`)
    const fence = 'ALLOWED_EMAIL_DOMAINS = "acme.com" # staff\n'
    const hosts = 'SITES_HOSTS = "Partners.acme.com=partners, docs.acme.com=docs"\n'
    const warn = (text: string) =>
      externalEmailWarnings({ sources: { 'a.toml': toml(text) }, hostsVars: ['SITES_HOSTS'] })
    expect(warn(fence + hosts)).toEqual([
      expect.stringMatching(
        /^a\.toml: ALLOWED_EMAIL_DOMAINS .*set PUBLIC_SITE_ANY_EMAIL_HOSTS=partners\.acme\.com,docs\.acme\.com$/
      ),
    ])
    const one = 'PUBLIC_SITE_ANY_EMAIL_HOSTS = "docs.acme.com"\n'
    expect(warn(fence + hosts + one)[0]).toMatch(/on partners\.acme\.com: .*HOSTS=docs\.acme\.com,/)
    const both = 'PUBLIC_SITE_ANY_EMAIL_HOSTS = "docs.acme.com,partners.acme.com"\n'
    for (const quiet of [hosts, fence, `${fence}SITES_HOSTS = ""`, fence + hosts + both]) {
      expect(warn(quiet), quiet).toEqual([])
    }
  })

  /** An app with a sites plugin, and another plugin that offers `role`. */
  function checkout(role: string) {
    const root = mkdtempSync(path.join(tmpdir(), 'rf-outside-email-'))
    made.push(root)
    const put = (rel: string, text: string) => {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      writeFileSync(path.join(root, rel), text)
    }
    const anchor = 'packages/plugin-pages/plugin.json'
    put(
      '.rocketflare.json',
      JSON.stringify({ surfaces: [{ id: 'pages', kind: 'plugin', anchor }] })
    )
    put(anchor, '{ "publicSites": { "hostsVar": "PAGES_HOSTS" } }')
    put('packages/plugin-people/src/contracts/index.ts', `export const roles = { [X]: ${role} }\n`)
    put('packages/shared/src/units.ts', 'export const APP_ROLES = {}\n')
    put('node_modules/.keep', '')
    put('apps/web/wrangler.toml', '[vars]\nALLOWED_EMAIL_DOMAINS = "acme.com"\nPAGES_HOSTS = ""\n')
    put('apps/web/wrangler.staging.toml', '[vars]\nPAGES_HOSTS = "pages.acme.com"\n')
    put('apps/web/.dev.vars', 'PAGES_HOSTS=pages.localhost=main\n')
    return root
  }

  it('reads a checkout: its plugins, their role, both tomls and .dev.vars over the first', () => {
    expect(checkoutEmailWarnings(checkout("{ like: 'member', external: true }"))).toEqual([
      expect.stringMatching(/^apps\/web\/\.dev\.vars: .*HOSTS=pages\.localhost$/),
    ])
    expect(checkoutEmailWarnings(checkout("{ like: 'member' }"))).toEqual([])
  })
})
