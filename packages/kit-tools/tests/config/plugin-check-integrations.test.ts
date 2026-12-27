/**
 * `pnpm plugin check` over a plugin that connects a service (`src/plugins/integration-rules.mjs`, with the
 * values `src/dev/integration-facts.ts` reads): what each rule sees, and what it leaves alone.
 */

import type { AgentToolContext, Tool } from '@rocketflare/kit-sdk/ai'
import type { IntegrationDefinition } from '@rocketflare/kit-sdk/integrations'
import { describe, expect, it } from 'vitest'
import { type IntegrationFacts, integrationFacts } from '../../src/dev/integration-facts'
import {
  connectTabs,
  integrationFindings,
  pluginModules,
  sealedCredentials,
  unguardedTools,
} from '../../src/plugins/integration-rules.mjs'
import { ownSourceDirs, shapeExceptionProblems } from '../../src/plugins/plugin-shape.mjs'

const PKG = 'packages/plugin-acme'
const APP = 'apps/web/src/plugins/acme'
const modules = (sources: Record<string, string>) =>
  pluginModules(
    Object.entries(sources).map(([file, text]) => ({ file, text })),
    {
      packageDir: PKG,
      packageJson: {
        name: '@acme/plugin-acme',
        exports: { './ui': './src/ui/index.ts', './contracts': './src/contracts/index.ts' },
      },
    }
  )

describe('a credential the plugin seals itself', () => {
  const names = (code: string) =>
    sealedCredentials(modules({ [`${PKG}/src/services/keys.ts`]: code })).map(s => s.name)

  it('is seen by what is sealed, or by where it goes', () => {
    expect(names('const row = await sealSecret(cfg, tokens.accessToken)')).toEqual(['accessToken'])
    expect(names('save({ refreshTokenEnc: await sealSecret(cfg, value) })')).toEqual([
      'refreshTokenEnc',
    ])
    expect(names('const api_key_enc = set ? await sealSecret(cfg, body.value) : null')).toEqual([
      'api_key_enc',
    ])
  })

  it('is not a client secret, a signing secret, or a test’s', () => {
    expect(names('const clientSecretEnc = await sealSecret(cfg, body.clientSecret)')).toEqual([])
    expect(names('const enc = await sealSecret(cfg, signingSecret)')).toEqual([])
    expect(names('// sealSecret(cfg, apiKey)\nconst apiKey = read()')).toEqual([])
    const test = { [`${PKG}/tests/api/a.test.ts`]: 'const k = await sealSecret(cfg, apiKey)' }
    expect(sealedCredentials(modules(test))).toEqual([])
  })
})

describe('tools that skip the permission of the pages', () => {
  const app = (tools: string, more: Record<string, string> = {}) => ({
    [`${PKG}/src/contracts/index.ts`]: `
      export const ACME_SUBJECT = 'AcmeInvoice'
      export const acmeShared = { id: 'acme', subjects: [ACME_SUBJECT] }`,
    [`${PKG}/src/schema/index.ts`]: `export * from './invoices'`,
    [`${PKG}/src/schema/invoices.ts`]: `export const acmeInvoices = pgTable('acme_invoices', {})`,
    [`${PKG}/src/services/list.ts`]: `
      import { acmeInvoices } from '../schema/index'
      export const list = db => db.select().from(acmeInvoices)`,
    [`${PKG}/src/integration.ts`]: `
      import { defineIntegration } from '@rocketflare/kit-sdk/integrations'
      import { acmeTools } from './tools'
      export const acme = defineIntegration({ id: 'acme', tools: acmeTools })`,
    [`${PKG}/src/tools.ts`]: tools,
    [`${APP}/ui.ts`]: `
      import { ACME_SUBJECT } from '@acme/plugin-acme/contracts'
      const read = { action: 'read', subject: ACME_SUBJECT }
      export const routes = [{ path: '/acme', guard: read }]`,
    ...more,
  })
  const reads = `
    import { list } from './services/list'
    export const acmeTools = ctx => [defineTool({ name: 'list', handler: () => list(ctx.db) })]`

  it('are seen when they read the plugin’s records and nothing asks', () => {
    expect(unguardedTools(modules(app(reads)))).toEqual([
      { file: `${PKG}/src/tools.ts`, table: 'acmeInvoices', subjects: ['AcmeInvoice'] },
    ])
  })

  it('are left alone when any code of the integration asks', () => {
    const asks = reads.replace(
      'ctx => [',
      "ctx => !toolCtx(ctx).can('read', 'AcmeInvoice') ? [] : ["
    )
    expect(unguardedTools(modules(app(asks)))).toEqual([])
    const service = {
      [`${PKG}/src/services/list.ts`]: `
        import { acmeInvoices } from '../schema/index'
        export const list = ctx => { assertMayRead(ctx); return ctx.db.select().from(acmeInvoices) }`,
    }
    expect(unguardedTools(modules(app(reads, service)))).toEqual([])
  })

  it('are left alone when they read only the vendor, or no page asks for a permission', () => {
    const vendor = `export const acmeTools = (ctx, client) => [defineTool({ name: 'list', handler: () => client.fetch('/x') })]`
    expect(unguardedTools(modules(app(vendor)))).toEqual([])
    expect(
      unguardedTools(modules(app(reads, { [`${APP}/ui.ts`]: 'export const routes = []' })))
    ).toEqual([])
  })
})

describe('a settings tab that connects a service', () => {
  const tab = (page: string, content = '<Suspense><Page /></Suspense>') =>
    connectTabs(
      modules({
        [`${APP}/ui.tsx`]: `
          const Page = lazy(() => import('./ui/pages/Settings'))
          const tabs = ({ can }) => can('manage', 'X') ? [{ id: 'acme', label: 'Acme', content: ${content} }] : []
          export const acmeUi = withPages(engine, { settingsTabs: tabs })`,
        [`${APP}/ui/pages/Settings.tsx`]: page,
        [`${PKG}/src/ui/index.ts`]: `export * from './hooks/useAcme'`,
        [`${PKG}/src/ui/hooks/useAcme.ts`]:
          'export const useConnect = () => api.post(`/api/acme/connect`, {})',
      })
    ).map(t => t.by)

  it('is one with a hidden API key field, or a request to connect', () => {
    expect(tab('export default () => <input type="password" value={apiKey} />')).toEqual([
      `${APP}/ui/pages/Settings.tsx`,
    ])
    expect(tab(`import { useConnect } from '@acme/plugin-acme/ui'`)).toEqual([
      `${PKG}/src/ui/hooks/useAcme.ts`,
    ])
  })

  it('is not one with other options, another secret, or nothing to show', () => {
    expect(tab('export default () => <input type="text" value={stages} />')).toEqual([])
    expect(tab('export default () => <input type="password" value={clientSecret} />')).toEqual([])
    expect(tab('export default () => <input type="password" value={apiKey} />', 'null')).toEqual([])
  })
})

describe('what an integration says of itself', () => {
  const ctx = {} as AgentToolContext
  const facts = async (definition: object) =>
    (
      await integrationFacts(
        [{ id: 'acme', integrations: [{ id: 'acme', title: 'Acme', ...definition } as never] }],
        ctx
      )
    )[0] as IntegrationFacts
  const tool = (name: string, extra: object = {}) => ({ name, ...extra }) as Tool

  it('names the tools that change something and ask nobody', async () => {
    const tools = () => [
      tool('list'),
      tool('gated', { sideEffects: true, requiresApproval: true }),
      tool('unsaid', { sideEffects: true }),
      tool('sometimes', {
        sideEffects: true,
        requiresApproval: false,
        requiresApprovalWhen: () => true,
      }),
      tool('send', { sideEffects: true, requiresApproval: false }),
    ]
    expect((await facts({ tools })).unasked).toEqual(['acme_send'])
    expect((await facts({ products: { mail: { title: 'Mail', tools } } })).unasked).toEqual([
      'acme_mail_send',
    ])
    const mcp = {
      tools: [
        { name: 'mail.read', approval: 'never', reads: true },
        { name: 'mail.send', approval: 'never' },
        { name: 'mail.asks', approval: 'never', approvalInRuns: 'ask' },
        { name: 'mail.other' },
      ],
    }
    expect((await facts({ mcp })).unasked).toEqual(['acme_mail_send'])
  })

  it('names what has no sentence, and a missing logo', async () => {
    expect(await facts({})).toMatchObject({ icon: false, unexplained: ['Acme'] })
    const products = {
      mail: { title: 'Mail', tools: () => [], permissions: ['Read your mail'] },
      files: { title: 'Files', tools: () => [] },
    }
    expect(await facts({ products, icon: 'data:,' })).toMatchObject({
      icon: true,
      unexplained: ['Files'],
    })
    expect((await facts({ products, permissions: ['Read it'] })).unexplained).toEqual([])
  })

  it('says why a builder that calls the vendor could not be read', async () => {
    const tools: IntegrationDefinition['tools'] = async (_ctx, client) => {
      await client.fetch('/tools')
      return []
    }
    expect((await facts({ tools })).error).toBe('client.fetch was used while the tools were built')
  })
})

describe('the code that is read', () => {
  it('is the package’s own and what it laid into the app, not its pristine scaffold or its skills', () => {
    const paths = [
      `${PKG}/**`,
      `${APP}/**`,
      'apps/cli/src/plugins/acme/**',
      '.claude/skills/acme/**',
    ]
    expect(ownSourceDirs(PKG, paths)).toEqual([`${PKG}/src`, APP, 'apps/cli/src/plugins/acme'])
  })
})

describe('the findings', () => {
  const fact: IntegrationFacts = {
    unit: 'acme',
    id: 'acme',
    mcp: false,
    icon: false,
    unexplained: ['Mail'],
    unasked: ['acme_send'],
    error: null,
  }
  const sealing = { [`${PKG}/src/keys.ts`]: 'const k = await sealSecret(cfg, body.apiKey)' }
  const run = (opinion: 'fail' | 'warn', manifest: object = {}, facts = [fact]) =>
    integrationFindings({
      id: 'acme',
      manifest,
      modules: modules(sealing),
      facts,
      opinion,
      anchor: `${PKG}/plugin.json`,
    })

  it('fail for harm everywhere, and for an opinion where the caller says so', () => {
    const severities = (opinion: 'fail' | 'warn') =>
      Object.fromEntries(run(opinion).findings.map(f => [f.key, f.severity]))
    const harm = {
      [`acme:vendor-credential:${PKG}/src/keys.ts`]: 'fail',
      'acme:unasked-change:acme_send': 'fail',
    }
    for (const opinion of ['fail', 'warn'] as const)
      expect(severities(opinion)).toEqual({
        ...harm,
        'acme:integration-logo:acme': opinion,
        'acme:integration-permissions:acme': opinion,
      })
  })

  it('become a note with a recorded reason, and only the one it names', () => {
    const shapeExceptions = [
      { rule: 'unasked-change', tool: 'acme_send', reason: 'Only to the person themselves.' },
      { rule: 'vendor-credential', file: `${PKG}/src/keys.ts`, reason: 'The app gives it out.' },
    ]
    const excused = run('warn', { shapeExceptions })
    expect(excused.findings.map(f => f.severity)).toEqual(['warn', 'warn'])
    expect(excused.notes).toHaveLength(2)
    const other = [{ ...fact, unasked: ['acme_delete'] }]
    expect(run('warn', { shapeExceptions }, other).findings.map(f => f.key)).toContain(
      'acme:unasked-change:acme_delete'
    )
  })

  it('let a settings tab stand with a recorded reason, for that file alone', () => {
    const page = `${APP}/ui/pages/Settings.tsx`
    const check = (file?: string) =>
      integrationFindings({
        id: 'acme',
        manifest: file
          ? { shapeExceptions: [{ rule: 'connect-tab', file, reason: 'A model of their own.' }] }
          : {},
        modules: modules({
          [`${APP}/ui.tsx`]: `
            const Page = lazy(() => import('./ui/pages/Settings'))
            export const acmeUi = withPages(engine, { settingsTabs: () => [{ id: 'acme', content: <Page /> }] })`,
          [page]: 'export default () => <input type="password" value={apiKey} />',
        }),
        facts: [],
        opinion: 'fail',
        anchor: `${PKG}/plugin.json`,
      })
    const found = check().findings
    expect(found).toMatchObject([{ severity: 'fail', key: `acme:connect-tab:${page}` }])
    expect(check(page)).toMatchObject({
      findings: [],
      notes: [expect.stringContaining('A model of their own.')],
    })
    expect(check(`${APP}/ui/pages/Other.tsx`).findings).toEqual(found)
  })

  it('take an exception only whole: its rule, what it is about, one line of reason', () => {
    const problems = (e: object) => shapeExceptionProblems({ shapeExceptions: [e] }).length
    expect(problems({ rule: 'unasked-change', tool: 'acme_send', reason: 'Why.' })).toBe(0)
    expect(problems({ rule: 'unasked-change', file: 'a.ts', reason: 'Why.' })).toBe(1)
    expect(problems({ rule: 'unasked-change', tool: 'acme_send', reason: ' ' })).toBe(1)
    expect(problems({ rule: 'integration-logo', file: 'a.ts', reason: 'Why.' })).toBe(1)
  })
})
