/**
 * `pnpm integration new` (`packages/kit-tools/src/integrations/new-integration.mjs`): the plan, and
 * the real thing: what it writes for both kinds of auth typechecks against the app, and the test it
 * writes passes without edits. Kit-only: it claims something about the kit's own generator.
 *
 * The end-to-end half writes a throw-away domain's files into the checkout, typechecks only them
 * (`tsc -p` over a temporary tsconfig) and runs only the written test (`vitest` over a temporary
 * config), then removes everything it wrote, pass or fail.
 *
 * R1 (a foundation that makes building an integration fast: the scaffold's output works as written)
 * and R3 (the scaffold's test asserts who each call ran as).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  addProperty,
  addToList,
  formatWritten,
  planIntegration,
  ScaffoldError,
  writePlan,
} from '../../../../packages/kit-tools/src/integrations/new-integration.mjs'

const REPO = path.resolve(import.meta.dirname, '../../../..')
const WEB = path.join(REPO, 'apps/web')
const UNIT = 'zz-scaffold-check'
/** A domain that does not exist yet: the scaffold creates it (`--new-domain`). */
const NEW_UNIT = 'zz-scaffold-new'
/** A plugin's package. */
const PLUGIN = 'zz-scaffold-plugin'
/** A plugin that does not exist yet (`--new-plugin`). */
const NEW_PLUGIN = 'zz-scaffold-made'
const inMemory = (present: string[]) => (rel: string) => present.includes(rel)

describe('the plan', () => {
  it('R1: an API-key integration is the integration and its test, and nothing about OAuth', () => {
    const plan = planIntegration({
      id: 'acme',
      unit: 'billing',
      exists: inMemory(['apps/web/src/billing']),
    })
    expect(plan.files.map((f: { path: string }) => f.path)).toEqual([
      'apps/web/src/billing/integrations/acme.ts',
      'apps/web/tests/billing/config/acme-integration.test.ts',
      'apps/web/tests/billing/api/acme-approval.test.ts',
      'packages/shared/src/billing/acme-access.ts',
    ])
    expect(plan.devVars).toBeNull()
    const source = plan.files[0].content
    expect(source).toContain('apiKeyAuth')
    expect(source).not.toContain('operatorApp')
    for (const part of [
      'hosts:',
      'health:',
      'list_items',
      'create_item',
      'requiresApproval: true',
    ]) {
      expect(source, part).toContain(part)
    }
  })

  it('R1: an OAuth integration also names the operator secrets, in the shared contract and the dev vars', () => {
    const plan = planIntegration({
      id: 'big-co',
      auth: 'oauth2',
      unit: 'billing',
      exists: inMemory(['apps/web/src/billing']),
    })
    const shared = plan.files.find((f: { path: string }) => f.path.endsWith('-config.ts'))
    expect(shared?.path).toBe('packages/shared/src/billing/big-co-config.ts')
    expect(shared?.content).toContain('BIG_CO_CLIENT_ID')
    expect(shared?.content).toContain('BIG_CO_CLIENT_SECRET')
    expect(plan.devVars?.append).toContain('# BIG_CO_CLIENT_SECRET=')
    expect(plan.files[0].content).toContain("clientIdKey: 'BIG_CO_CLIENT_ID'")
  })

  it('R1: a missing domain is refused with the flag that creates it, and created with it', () => {
    const none = inMemory([])
    expect(() => planIntegration({ id: 'crm-link', unit: 'crm-link', exists: none })).toThrow(
      /--new-domain/
    )
    const present = inMemory(['apps/web/src/app.ts', 'packages/shared/src/app.ts'])
    const plan = planIntegration({
      id: 'crm-link',
      unit: 'crm-link',
      exists: present,
      newDomain: true,
      title: 'Acme CRM',
      host: 'api.acmecrm.com',
    })
    expect(plan.files.map((f: { path: string }) => f.path).sort()).toEqual([
      'apps/web/src/crm-link/index.ts',
      'apps/web/src/crm-link/integrations/crm-link.ts',
      'apps/web/tests/crm-link/api/crm-link-approval.test.ts',
      'apps/web/tests/crm-link/config/crm-link-integration.test.ts',
      'packages/shared/src/crm-link/index.ts',
    ])
    expect(plan.edits.map((e: { path: string }) => e.path)).toEqual([
      'apps/web/src/app.ts',
      'packages/shared/src/app.ts',
    ])
    const source = plan.files.find((f: { path: string }) =>
      f.path.endsWith('integrations/crm-link.ts')
    )
    expect(source?.content).toContain("title: 'Acme CRM'")
    expect(source?.content).toContain("hosts: ['api.acmecrm.com']")
    expect(source?.content).not.toContain('example.com')
    // An existing domain is never re-created, whatever the flag says.
    const there = planIntegration({
      id: 'acme',
      unit: 'billing',
      exists: inMemory(['apps/web/src/billing']),
      newDomain: true,
    })
    expect(there.files.map((f: { path: string }) => f.path)).not.toContain(
      'apps/web/src/billing/index.ts'
    )
  })

  it('R1: --title and --host are checked, so a quote or a URL cannot break the generated file', () => {
    const exists1 = inMemory(['apps/web/src/billing'])
    const plan = (over: object) =>
      planIntegration({ id: 'acme', unit: 'billing', exists: exists1, ...over })
    expect(() => plan({ title: "Acme's" })).toThrow(/--title/)
    expect(() => plan({ host: 'https://api.acme.com' })).toThrow(/--host/)
    expect(() => plan({ host: 'localhost' })).toThrow(/--host/)
    expect(() => plan({ auth: 'oauth2', loginHost: 'nope' })).toThrow(/--login-host/)
    expect(plan({ title: 'Rocketflare CRM' }).files[0].content).toContain('Rocketflare CRM')
  })

  it('R1: addToList keeps the entries a list already has', () => {
    const src = `import type { X } from 'x'\n\nexport const APP_DOMAINS = [a, b] as const satisfies readonly X[]\n`
    const out = addToList(src, {
      list: 'APP_DOMAINS',
      importLine: "import { c } from './c'",
      entry: 'c',
    })
    expect(out).toContain('APP_DOMAINS = [a, b, c] as const')
    expect(out).toContain("import { c } from './c'")
    expect(() =>
      addToList('export {}', { list: 'APP_DOMAINS', importLine: '', entry: 'c' })
    ).toThrow(/by hand/)
  })

  const CONTRACT = `import { z } from 'zod'

export const billingShared = {
  id: 'billing',
  label: 'Billing',
} as const
`
  const SERVER = `import { billingShared } from './contracts/index'

export const billingEngine = {
  shared: billingShared,
}
`
  /** A plan over a plugin's package holding `files`, and those files once the plan has edited them. */
  const inPlugin = (files: Record<string, string>, over: object = {}) => {
    const at = (rel: string) => `packages/plugin-billing/${rel}`
    const read = (rel: string) => files[rel.replace('packages/plugin-billing/', '')] ?? null
    const plan = planIntegration({
      id: 'acme',
      unit: 'billing',
      exists: rel => rel === 'packages/plugin-billing' || read(rel) !== null,
      read,
      ...over,
    })
    const edited: Record<string, string> = {}
    for (const e of plan.edits)
      edited[e.path] = e.update(edited[e.path] ?? (read(e.path) as string))
    return { plan, paths: plan.files.map(f => f.path), edited, at }
  }

  it('a plugin gets everything in its package, wired, with a permission of its own', () => {
    const { plan, paths, edited, at } = inPlugin(
      { 'src/contracts/index.ts': CONTRACT, 'src/server.ts': SERVER },
      { auth: 'oauth2' }
    )
    expect(paths).toEqual([
      at('src/integrations/acme.ts'),
      at('tests/config/acme-integration.test.ts'),
      at('tests/api/acme-approval.test.ts'),
      at('src/contracts/acme-access.ts'),
      at('src/contracts/acme-config.ts'),
    ])
    expect(plan.files[1].content).toContain("from '@rocketflare/kit-testkit/integrations'")
    const contract = edited[at('src/contracts/index.ts')]
    expect(contract).toContain('subjects: [BILLING_ACME_SUBJECT],')
    expect(contract).toContain('config: { ...acmeConfig },')
    const server = edited[at('src/server.ts')]
    expect(server).toContain('integrations: [acmeIntegration],')
    expect(server).toContain('grants: {')
    expect(server).toContain("from './contracts/acme-access'")
    expect(plan.notes.join('\n')).toContain('packages/plugin-billing/plugin.json')
  })

  it('a unit that has a permission keeps it, and what cannot be placed is a note', () => {
    const contract = `export const BILLING_SUBJECT = 'BillingInvoice'
export const billingShared = {
  id: 'billing',
  subjects: [BILLING_SUBJECT],
}
`
    const { plan, paths, edited, at } = inPlugin({
      'src/contracts/index.ts': contract,
      'src/server.ts': SERVER.replace('\n}', '\n  integrations: [other],\n}'),
    })
    expect(paths).toHaveLength(3)
    expect(plan.files[0].content).toContain("ctx.can?.('read', BILLING_SUBJECT)")
    expect(edited[at('src/server.ts')]).toContain('integrations: [other, acmeIntegration],')
    expect(edited[at('src/server.ts')]).not.toContain('grants')
    const odd = inPlugin({
      'src/contracts/index.ts': contract,
      'src/server.ts': 'export const billingEngine = make(billingShared)\n',
    })
    expect(odd.edited).toEqual({})
    expect(odd.plan.notes.join('\n')).toContain('integrations: [acmeIntegration]')
    const computed = '  shared: billingShared,\n  integrations: all(),\n'
    const step = { importLine: '', anchor: /^ {2}shared: \w+,$/m, property: 'integrations: [x],' }
    expect(addProperty(computed, step)).toBeNull()
  })

  it('a new plugin is a whole package of the app’s own, and nothing there is written over', () => {
    const versions = { dependencies: { zod: '^4.6.7' }, devDependencies: { vitest: '^5.0.5' } }
    const files: Record<string, string> = {
      '.rocketflare.json': '{ "kit": { "version": "2.3.4" } }',
      'apps/web/package.json': JSON.stringify(versions),
    }
    const plan = (over: object = {}, there: string[] = []) =>
      planIntegration({
        id: 'acme',
        unit: 'acme',
        auth: 'oauth2',
        newPlugin: true,
        exists: rel => rel in files || there.includes(rel),
        read: rel => files[rel] ?? null,
        ...over,
      })
    const made = Object.fromEntries(plan().files.map(f => [f.path, f.content]))
    const manifest = JSON.parse(made['packages/plugin-acme/plugin.json'] as string)
    expect(manifest).toMatchObject({ id: 'acme', repo: '.', kit: '>=2.3.4 <3' })
    expect(manifest.vars.map((v: { key: string }) => v.key)).toEqual([
      'ACME_CLIENT_ID',
      'ACME_CLIENT_SECRET',
    ])
    expect(JSON.parse(made['packages/plugin-acme/package.json'] as string)).toMatchObject({
      peerDependencies: { zod: '^4.6.7' },
      devDependencies: { vitest: '^5.0.5' },
    })
    expect(made).toHaveProperty(['packages/plugin-acme/src/integrations/acme.ts'])
    // One that is there keeps its own files, and an id is one kind of unit.
    const kept = plan({}, ['packages/plugin-acme', 'packages/plugin-acme/package.json']).files.map(
      f => f.path
    )
    expect(kept).not.toContain('packages/plugin-acme/plugin.json')
    expect(() => plan({}, ['apps/web/src/acme'])).toThrow(/domain this app has/)
  })

  it('says how it is used when asked, and does nothing', () => {
    const bin = path.join(REPO, 'packages/kit-tools/bin/integration.mjs')
    for (const args of [['--help'], ['new', '--help'], ['new', 'acme', '-h']])
      expect(execFileSync('node', [bin, ...args], { encoding: 'utf8' })).toMatch(/^usage:/)
  })

  it('refuses a bad id, an unknown auth or unit, and never overwrites a file', () => {
    const exists1 = inMemory(['apps/web/src/billing'])
    expect(() => planIntegration({ id: 'Bad Id', unit: 'billing', exists: exists1 })).toThrow(
      ScaffoldError
    )
    expect(() =>
      planIntegration({ id: 'acme', auth: 'basic', unit: 'billing', exists: exists1 })
    ).toThrow(/apikey or oauth2/)
    expect(() => planIntegration({ id: 'acme', unit: 'nowhere', exists: exists1 })).toThrow(
      /No domain "nowhere".*no plugin/
    )
    const taken = inMemory(['apps/web/src/billing', 'apps/web/src/billing/integrations/acme.ts'])
    expect(() => planIntegration({ id: 'acme', unit: 'billing', exists: taken })).toThrow(
      /Not overwriting/
    )
  })

  it('adds the dev vars block once', () => {
    const files = new Map<string, string>([['apps/web/.dev.vars.example', '# existing\n']])
    const fake = {
      mkdirSync: () => undefined,
      writeFileSync: (p: string, c: string) => void files.set(path.relative('/r', p), c),
      existsSync: (p: string) => files.has(path.relative('/r', p)),
      readFileSync: (p: string) => files.get(path.relative('/r', p)) ?? '',
    }
    const plan = planIntegration({
      id: 'big',
      auth: 'oauth2',
      unit: 'u',
      exists: inMemory(['apps/web/src/u']),
    })
    writePlan(plan, '/r', fake as never)
    const once = files.get('apps/web/.dev.vars.example')
    expect(once).toContain('# BIG_CLIENT_ID=')
    files.delete('apps/web/src/u/integrations/big.ts')
    files.delete('apps/web/tests/u/config/big-integration.test.ts')
    files.delete('packages/shared/src/u/big-config.ts')
    writePlan(plan, '/r', fake as never)
    expect(files.get('apps/web/.dev.vars.example')).toBe(once)
  })
})

describe('what it writes', () => {
  // A scratch root inside `apps/web/node_modules` (git-ignored, and not in any scan of the sources,
  // which run beside this test), so packages resolve as they do from the app.
  const SCRATCH = path.join(WEB, 'node_modules/.scaffold-check')
  const scratchRead = (rel: string) =>
    scratchExists(rel) ? fs.readFileSync(path.join(SCRATCH, rel), 'utf8') : null
  /** A domain and a plugin's package as they are before their first integration, with no permission yet. */
  const UNIT_FILES = {
    [`packages/shared/src/${UNIT}/index.ts`]: `import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'

export const checkShared = {
  id: '${UNIT}',
  label: 'Check',
} as const satisfies SharedDomain
`,
    [`apps/web/src/${UNIT}/index.ts`]: `import { defineDomain } from '@rocketflare/kit-sdk/domain'
import { checkShared } from '@rocketflare/shared/${UNIT}/index'

export const check = defineDomain({
  id: '${UNIT}',
  shared: checkShared,
})
`,
    [`packages/plugin-${PLUGIN}/src/contracts/index.ts`]: `import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/api'

export const pluginShared = {
  id: '${PLUGIN}',
  label: 'Plugin',
} as const satisfies SharedPlugin
`,
    [`packages/plugin-${PLUGIN}/src/server.ts`]: `import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { pluginShared } from './contracts/index'

export const pluginEngine = {
  shared: pluginShared,
} satisfies ServerPlugin<typeof pluginShared>
`,
  }
  const scratchExists = (rel: string) => fs.existsSync(path.join(SCRATCH, rel))
  const BIOME_BIN = path.join(REPO, 'node_modules/.bin/biome')
  const BIOME = path.join(os.tmpdir(), 'scaffold-check-biome')
  const clean = () => {
    fs.rmSync(SCRATCH, { recursive: true, force: true })
    fs.rmSync(BIOME, { recursive: true, force: true })
  }
  let count = 0

  /** Every file the scaffold wrote or edited, as the scratch root sees it. */
  let writtenFiles: string[] = []
  let formatted = ''

  beforeAll(() => {
    clean()
    fs.mkdirSync(path.join(SCRATCH, 'apps/web/src', UNIT), { recursive: true })
    for (const [file, text] of Object.entries(UNIT_FILES)) {
      fs.mkdirSync(path.dirname(path.join(SCRATCH, file)), { recursive: true })
      fs.writeFileSync(path.join(SCRATCH, file), text)
    }
    // The app's contracts, whole: they register each listed unit's permissions, which the tools name.
    // Both halves of the units above are listed by hand; the new domain by the scaffold.
    fs.cpSync(path.join(REPO, 'packages/shared/src'), path.join(SCRATCH, 'packages/shared/src'), {
      recursive: true,
    })
    fs.copyFileSync(
      path.join(REPO, 'apps/web/src/app.ts'),
      path.join(SCRATCH, 'apps/web/src/app.ts')
    )
    const contracts = path.join(SCRATCH, 'packages/shared/src/app.ts')
    const listed = [
      [`./${UNIT}/index`, 'checkShared'],
      [`../../plugin-${PLUGIN}/src/contracts/index`, 'pluginShared'],
      [`../../plugin-${NEW_PLUGIN}/src/contracts/index`, 'zzScaffoldMadeShared'],
    ].reduce(
      (text, [from, entry]) =>
        addToList(text, {
          list: 'SHARED_DOMAINS',
          importLine: `import { ${entry} } from '${from}'`,
          entry: `${entry}`,
        }),
      fs.readFileSync(contracts, 'utf8')
    )
    fs.writeFileSync(contracts, listed)
    for (const [id, auth, unit, newDomain] of [
      ['scaffold-key', 'apikey', UNIT, false],
      ['scaffold-oauth', 'oauth2', UNIT, false],
      ['scaffold-fresh', 'oauth2', NEW_UNIT, true],
      ['scaffold-packed', 'oauth2', PLUGIN, false],
      [NEW_PLUGIN, 'apikey', NEW_PLUGIN, false],
    ] as const) {
      const written = writePlan(
        planIntegration({
          id,
          auth,
          unit,
          newDomain,
          newPlugin: unit === NEW_PLUGIN,
          exists: scratchExists,
          read: scratchRead,
        }),
        SCRATCH,
        fs
      )
      count += written.length
      writtenFiles.push(...written)
    }
    writtenFiles = [...new Set(writtenFiles)]
    // The CLI formats what it wrote (`bin/integration.mjs`). Biome does not process files under
    // `node_modules`, where the scratch root sits, so the files go through a copy of the repo's
    // config in a temporary folder and come back formatted.
    const config = JSON.parse(fs.readFileSync(path.join(REPO, 'biome.json'), 'utf8'))
    config.vcs.enabled = false
    config.root = true
    config.files.includes = ['**/*.ts']
    fs.rmSync(BIOME, { recursive: true, force: true })
    fs.mkdirSync(BIOME, { recursive: true })
    fs.writeFileSync(path.join(BIOME, 'biome.json'), JSON.stringify(config))
    const ts = writtenFiles.filter(f => f.endsWith('.ts'))
    for (const f of ts) {
      fs.mkdirSync(path.dirname(path.join(BIOME, f)), { recursive: true })
      fs.copyFileSync(path.join(SCRATCH, f), path.join(BIOME, f))
    }
    formatted = formatWritten(ts, {
      cwd: BIOME,
      // `pnpm exec biome …` needs a package; the repo's biome binary does the same from here.
      run: (_pnpm: string, args: string[], opts: object) =>
        execFileSync(BIOME_BIN, args.slice(2), { ...opts, encoding: 'utf8', stdio: 'pipe' }),
    })
    for (const f of ts) fs.copyFileSync(path.join(BIOME, f), path.join(SCRATCH, f))
  })
  afterAll(clean)

  it('R1: the files typecheck against the app', { timeout: 180_000 }, () => {
    fs.writeFileSync(
      path.join(SCRATCH, 'tsconfig.json'),
      JSON.stringify({
        extends: path.join(WEB, 'tsconfig.json'),
        compilerOptions: {
          paths: {
            '@/*': [`${SCRATCH}/apps/web/src/*`, `${WEB}/src/*`],
            '@testkit/*': [`${REPO}/packages/kit-testkit/src/*`],
            '@rocketflare/shared/*': [
              `${SCRATCH}/packages/shared/src/*`,
              `${REPO}/packages/shared/src/*`,
            ],
          },
        },
        // The scratch root sits in node_modules, which the app's tsconfig skips. A package's own type
        // registrations stand in for an app's, and this is one.
        exclude: ['**/registry.test-d.ts'],
        include: [
          `${SCRATCH}/apps/**/*.ts`,
          `${SCRATCH}/packages/**/*.ts`,
          ...(fs.existsSync(path.join(WEB, 'worker-configuration.d.ts'))
            ? [path.join(WEB, 'worker-configuration.d.ts')]
            : []),
        ],
      })
    )
    try {
      execFileSync('pnpm', ['exec', 'tsc', '--noEmit', '-p', path.join(SCRATCH, 'tsconfig.json')], {
        cwd: WEB,
        encoding: 'utf8',
        stdio: 'pipe',
      })
    } catch (error) {
      throw new Error(
        `the scaffold's output does not typecheck:\n${(error as { stdout?: string }).stdout}`
      )
    }
    expect(count).toBeGreaterThanOrEqual(9)
    // Not vacuous: the same program does see a file of the scratch root.
    const listed = execFileSync(
      'pnpm',
      ['exec', 'tsc', '--noEmit', '--listFilesOnly', '-p', path.join(SCRATCH, 'tsconfig.json')],
      { cwd: WEB, encoding: 'utf8' }
    )
    expect(listed).toContain('scaffold-oauth.ts')
  })

  it('R1: the files pass biome as written, with no --write afterwards', {
    timeout: 120_000,
  }, () => {
    expect(formatted).toBe('')
    expect(writtenFiles.length).toBeGreaterThanOrEqual(9)
    try {
      execFileSync(
        BIOME_BIN,
        ['check', '--error-on-warnings', ...writtenFiles.filter(f => f.endsWith('.ts'))],
        { cwd: BIOME, encoding: 'utf8', stdio: 'pipe' }
      )
    } catch (error) {
      const e = error as { stdout?: string; stderr?: string }
      throw new Error(`the scaffold's output fails biome check:\n${e.stdout}\n${e.stderr}`)
    }
  })

  it('R1: a fresh domain is wired into both lists', { timeout: 120_000 }, () => {
    const web = fs.readFileSync(path.join(SCRATCH, 'apps/web/src/app.ts'), 'utf8')
    const shared = fs.readFileSync(path.join(SCRATCH, 'packages/shared/src/app.ts'), 'utf8')
    expect(web).toContain(`APP_DOMAINS = [zzScaffoldNew] as const`)
    expect(shared).toMatch(/SHARED_DOMAINS = \[[^\]]*\bzzScaffoldNewShared,?\s*\] as const/)
  })

  it('R3: the test it writes passes as written, and asserts who each call ran as', {
    timeout: 180_000,
  }, () => {
    fs.writeFileSync(
      path.join(SCRATCH, 'vitest.config.ts'),
      `import { defineConfig } from 'vitest/config'
export default defineConfig({
  root: ${JSON.stringify(SCRATCH)},
  test: { include: ['apps/web/tests/*/config/*.test.ts', 'packages/*/tests/config/*.test.ts'], exclude: [], environment: 'node' },
  resolve: {
    alias: [
      { find: /^@testkit\\/integrations$/, replacement: ${JSON.stringify(`${REPO}/packages/kit-testkit/src/integrations.ts`)} },
      { find: /^@rocketflare\\/shared\\/(zz-.*)$/, replacement: ${JSON.stringify(`${SCRATCH}/packages/shared/src/`)} + '$1' },
      { find: /^@\\//, replacement: ${JSON.stringify(`${SCRATCH}/apps/web/src/`)} },
    ],
  },
})
`
    )
    fs.mkdirSync(path.join(SCRATCH, 'apps/web/tests', NEW_UNIT, 'config'), { recursive: true })
    fs.writeFileSync(
      path.join(SCRATCH, 'apps/web/tests', NEW_UNIT, 'config/domain-wired.test.ts'),
      `import { expect, it } from 'vitest'
import { APP_DOMAINS } from '../../../src/app'
import { SHARED_DOMAINS } from '../../../../../packages/shared/src/app'

it('the new domain loads, and its two halves agree', () => {
  expect(APP_DOMAINS.map(d => d.id)).toEqual(['${NEW_UNIT}'])
  expect(SHARED_DOMAINS.map(d => d.id)).toContain('${NEW_UNIT}')
  expect(APP_DOMAINS[0]?.integrations?.map(i => i.id)).toEqual(['scaffold-fresh'])
})
`
    )
    fs.writeFileSync(
      path.join(SCRATCH, `packages/plugin-${PLUGIN}/tests/config/plugin-wired.test.ts`),
      `import { expect, it } from 'vitest'
import { pluginEngine } from '../../src/server'

it('the plugin lists the integration and grants the permission its tools ask for', () => {
  expect(pluginEngine.integrations.map(i => i.id)).toEqual(['scaffold-packed'])
  const granted: unknown[][] = []
  pluginEngine.grants.member((...rule: unknown[]) => granted.push(rule))
  // What its two tools ask for, and nothing for support staff until somebody decides.
  expect(granted.map(([action]) => action)).toEqual(['read', 'create'])
  expect(new Set(granted.map(([, subject]) => subject))).toEqual(new Set(pluginEngine.shared.subjects))
  expect(pluginEngine.grants).not.toHaveProperty('support')
})
`
    )
    let out = ''
    try {
      out = execFileSync(
        'pnpm',
        ['exec', 'vitest', 'run', '--config', path.join(SCRATCH, 'vitest.config.ts')],
        {
          cwd: WEB,
          encoding: 'utf8',
          stdio: 'pipe',
          // CI forces colour, which puts escape codes between "Tests" and the count.
          env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
        }
      )
    } catch (error) {
      const e = error as { stdout?: string; stderr?: string }
      throw new Error(`the scaffold's test does not pass:\n${e.stdout}\n${e.stderr}`)
    }
    expect(out).toMatch(/Tests\s+32 passed/)
    const source = fs.readFileSync(
      path.join(SCRATCH, `apps/web/tests/${UNIT}/config/scaffold-key-integration.test.ts`),
      'utf8'
    )
    expect(source).toContain('ranAs')
  })
})
