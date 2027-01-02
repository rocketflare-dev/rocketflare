import { existsSync } from 'node:fs'
import path from 'node:path'
import type { Database } from '@rocketflare/kit-core/db/client'
import { MAX_PUBLIC_MOUNT_BODY_BYTES } from '@rocketflare/kit-core/http/middleware/body-limit'
import {
  type OutsideMountUnit,
  outsideMountProblems,
} from '@rocketflare/kit-core/http/outside-mounts'
import { createRouter } from '@rocketflare/kit-core/http/router'
import {
  evaluateSsoPolicy,
  evaluateSsoPolicyForAll,
  ssoAllows,
  ssoRequiredLoginPath,
} from '@rocketflare/kit-core/identity/sign-in/sso-policy'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import {
  DECLARED_ENTRIES,
  deepImportIssue,
  eventDeclarationIssues,
  headerItemIssues,
  isPluginEntry,
  isPluginFile,
  pluginIdOfPath,
  pluginImportFindings,
  pluginImportIssue,
  publicMountIssues,
  publicMountOptionIssues,
  publicSiteIssues,
  queryKeyRootIssues,
  uiEntryIssues,
} from '@rocketflare/kit-testkit/fixtures/plugins'
import type { AgentKey, CORE_AGENT_KEYS } from '@rocketflare/shared/ai/agents'
import type { CoreJobType, JobOf, JobType } from '@rocketflare/shared/jobs'
import type { Subjects } from '@rocketflare/shared/permissions'
import {
  type AgentKeyOf,
  type EventNameOf,
  type EventPayloadOf,
  type FeatureKeyOf,
  isPluginId,
  type JobTypeOf,
  type SharedPlugin,
} from '@rocketflare/shared/plugins'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { loadConfig } from '@/config'
import { SERVER_PLUGINS, serverPlugins } from '@/plugins/server'
import { UI_PLUGINS, uiPlugins } from '@/plugins/ui'
import { kitUi } from '@/ui/kit'

// The kit's query families as the app's UI assembly merges them: the app's view of the keys.
const { queryKeys } = kitUi

const REPO_ROOT = path.resolve(__dirname, '../../../..')

// ---- the helpers, against fixtures --------------------------------------------------------------

describe('plugin ids', () => {
  it('are a namespace, and never the kit', () => {
    expect(isPluginId('analytics')).toBe(true)
    expect(isPluginId('example-feature')).toBe(true)
    expect(isPluginId('Analytics')).toBe(false)
    expect(isPluginId('2fa')).toBe(false)
    expect(isPluginId('my_plugin')).toBe(false)
    // The kit's own name is reserved too: kit-core's runtime-names test pins it.
  })
})

describe('query-key roots', () => {
  it('must carry the plugin id, so one plugin cannot invalidate another', () => {
    expect(queryKeyRootIssues('orders', ['orders:list', 'orders:detail'])).toEqual([])
    expect(queryKeyRootIssues('orders', ['orders'])).toHaveLength(1)
    expect(queryKeyRootIssues('orders', ['documents'])).toHaveLength(1)
  })
})

describe('header items', () => {
  it('are unique per plugin, kebab-case, placed center or end, with a finite order', () => {
    expect(
      headerItemIssues('search', [
        { id: 'trigger', placement: 'center', order: -1 },
        { id: 'help' },
      ])
    ).toEqual([])
    expect(headerItemIssues('search', [{ id: 'a' }, { id: 'a' }])).toHaveLength(1)
    expect(headerItemIssues('search', [{ id: 'Bad id' }])).toHaveLength(1)
    expect(headerItemIssues('search', [{ id: 'x', placement: 'start' }])).toHaveLength(1)
    expect(headerItemIssues('search', [{ id: 'x', order: Number.NaN }])).toHaveLength(1)
  })
})

describe('public mounts', () => {
  it('live under /api/hooks/<id> and nowhere else', () => {
    expect(publicMountIssues('orders', ['/api/hooks/orders'], ['/api/orders'])).toEqual([])
    expect(publicMountIssues('orders', ['/api/hooks/orders/stripe'], [])).toEqual([])
    expect(publicMountIssues('orders', ['/api/orders/webhook'], [])).toHaveLength(1)
    // Another plugin's slot, and a prefix that merely starts with the id, are both refused.
    expect(publicMountIssues('orders', ['/api/hooks/billing'], [])).toHaveLength(1)
    expect(publicMountIssues('orders', ['/api/hooks/orders-x'], [])).toHaveLength(1)
  })

  it('stop being refused outside /api/hooks/<id> only when declared as an outside mount', () => {
    // Undeclared: a public route outside /api/hooks/<id> is still refused, whatever it is for.
    expect(publicMountIssues('orders', ['/api/vendor/webhook'], [])).toHaveLength(1)
    // Declared, with a reason: the same path is an outside mount, which the app checks when it is
    // built (`@rocketflare/kit-core/http/outside-mounts`) and `plugin check` lists as a warning.
    const declared = {
      id: 'orders',
      outsideMounts: [
        {
          path: '/api/vendor/webhook',
          router: createRouter(),
          access: 'public',
          reason: "the vendor's console fixes this URL",
        },
      ],
    } as const satisfies OutsideMountUnit
    expect(publicMountIssues('orders', [], [])).toEqual([])
    expect(outsideMountProblems([declared], [])).toEqual([])
    expect(outsideMountProblems([declared, { id: 'vendor' }], [])).toHaveLength(1)
  })

  it('never share /api/hooks with an authed mount', () => {
    expect(publicMountIssues('orders', [], ['/api/hooks/orders'])[0]).toMatch(
      /public by definition/
    )
    expect(publicMountIssues('orders', [], ['/api/hooks'])).toHaveLength(1)
  })

  it('declare guards the host can enforce, and never an unbounded body', () => {
    const at = '/api/hooks/orders'
    expect(publicMountOptionIssues('orders', at, undefined)).toEqual([])
    expect(publicMountOptionIssues('orders', at, { rateLimit: false })).toEqual([])
    expect(
      publicMountOptionIssues('orders', at, {
        rateLimit: { max: 600, windowSeconds: 60 },
        bodyLimitBytes: MAX_PUBLIC_MOUNT_BODY_BYTES,
      })
    ).toEqual([])
    expect(
      publicMountOptionIssues('orders', at, { rateLimit: { max: 0, windowSeconds: 60 } })
    ).toHaveLength(1)
    expect(
      publicMountOptionIssues('orders', at, { rateLimit: { max: 10, windowSeconds: 0.5 } })
    ).toHaveLength(1)
    expect(
      publicMountOptionIssues('orders', at, { bodyLimitBytes: MAX_PUBLIC_MOUNT_BODY_BYTES + 1 })[0]
    ).toMatch(/exceeds/)
    // The ceiling is the app's: a raised one admits what the default refuses.
    const big = { bodyLimitBytes: MAX_PUBLIC_MOUNT_BODY_BYTES * 2 }
    expect(publicMountOptionIssues('orders', at, big, MAX_PUBLIC_MOUNT_BODY_BYTES * 2)).toEqual([])
    expect(publicMountOptionIssues('orders', at, { bodyLimitBytes: 0 })).toHaveLength(1)
    expect(publicMountOptionIssues('orders', at, { bodyLimitBytes: 1.5 })).toHaveLength(1)
  })
})

describe('public sites', () => {
  const site = { id: 'sites', hosts: ['www.example.com'] }

  it('accepts a well-formed claim, a dormant one and a local one', () => {
    expect(
      publicSiteIssues([
        {
          ...site,
          forms: [{ path: '/forms/contact', bodyLimitBytes: 1024 }],
          csp: [{ scriptSrc: ['https://plausible.io'], formAction: ["'self'"] }],
        },
      ])
    ).toEqual([])
    expect(publicSiteIssues([{ id: 'sites', hosts: null }])).toEqual([])
    expect(publicSiteIssues([{ id: 'sites', hosts: ['www.localhost'] }])).toEqual([])
  })

  it.each([
    'WWW.example.com',
    'www.example.com:8080',
    'https://www.example.com',
    'www.example.com/',
    '*.example.com',
    '',
  ])('refuses the malformed host %j', host => {
    expect(publicSiteIssues([{ id: 'sites', hosts: [host] }])[0]).toMatch(/must be lowercase/)
  })

  it('refuses a host claimed twice, or the app host', () => {
    expect(publicSiteIssues([site, { id: 'other', hosts: ['www.example.com'] }])[0]).toMatch(
      /already claimed by sites/
    )
    expect(publicSiteIssues([site], 'www.example.com')[0]).toMatch(/app's own host/)
  })

  it('refuses a form under the paths the kit signs visitors in on', () => {
    const forms = [{ path: '/__auth/request' }]
    expect(publicSiteIssues([{ ...site, forms }])[0]).toMatch(/the kit's own/)
  })

  it('refuses a form path that is not exact and absolute, or a limit over the max', () => {
    for (const path of ['forms/contact', '//forms', '/forms?x=1', '/forms/:id', '/forms/*']) {
      expect(publicSiteIssues([{ ...site, forms: [{ path }] }])[0]).toMatch(/exact absolute path/)
    }
    const tooBig = { path: '/forms/contact', bodyLimitBytes: MAX_PUBLIC_MOUNT_BODY_BYTES + 1 }
    expect(publicSiteIssues([{ ...site, forms: [tooBig] }])[0]).toMatch(/bodyLimitBytes/)
    expect(
      publicSiteIssues([
        { ...site, forms: [{ path: '/f', rateLimit: { max: 0, windowSeconds: 60 } }] },
      ])
    ).toHaveLength(1)
  })

  it.each([
    "'unsafe-inline'",
    "'UNSAFE-EVAL'",
    "'unsafe-hashes'",
    "'sha256-abc'",
    "'nonce-abc'",
    '*',
    'https://*.example.com',
    'data:',
    'https://a.example; script-src *',
    'https://a.example https://b.example',
  ])('refuses the CSP source %j', source => {
    expect(publicSiteIssues([{ ...site, csp: [{ scriptSrc: [source] }] }])[0]).toMatch(/forbidden/)
  })

  it.each([
    "'self'",
    'https:',
    'www.example.com',
    'https://www.example.com',
    'https://www.example.com/',
    'https://www.example.com/assets/',
    'https://www.example.com/assets/main.js',
    'https://WWW.example.com:8443/assets/',
  ])('refuses the script source %j, which reaches the admin bundle', source => {
    expect(publicSiteIssues([{ ...site, csp: [{ scriptSrc: [source] }] }])[0]).toMatch(
      /admin bundle/
    )
  })

  it.each([
    'https://www.example.com/site-assets/',
    'https://www.example.com/js/app.js',
    'https://other.example.com/assets/',
    'https://plausible.io',
  ])('accepts the script source %j', source => {
    expect(publicSiteIssues([{ ...site, csp: [{ scriptSrc: [source] }] }])).toEqual([])
  })

  it('checks every directive', () => {
    expect(publicSiteIssues([{ ...site, csp: [{ frameSrc: ['*'] }] }])).toHaveLength(1)
    expect(publicSiteIssues([{ ...site, csp: [{ imgSrc: ['data:'] }] }])).toHaveLength(1)
    expect(publicSiteIssues([{ ...site, csp: [{ connectSrc: ['*'] }] }])).toHaveLength(1)
    expect(publicSiteIssues([{ ...site, csp: [{ formAction: ['*'] }] }])).toHaveLength(1)
  })
})

describe('plugin events (D42)', () => {
  const declared = [
    { id: 'sites', events: ['sites.form.submitted', 'sites.page.published'] },
    { id: 'crm', events: ['crm.lead.created'] },
  ]

  it('accepts namespaced names, and subscriptions to them', () => {
    expect(
      eventDeclarationIssues({
        declared,
        handlers: [
          { owner: 'crm', event: 'sites.form.submitted', name: 'make-lead' },
          { owner: 'app', event: 'crm.lead.created', name: 'notify-sales' },
        ],
        agentEvents: [{ agentKey: 'crm.qualify', event: 'sites.form.submitted', kind: 'trigger' }],
      })
    ).toEqual([])
  })

  it('refuses a mis-prefixed, a kit. and a malformed name, and one declared twice', () => {
    expect(
      eventDeclarationIssues({
        declared: [
          ...declared,
          { id: 'kit', events: ['kit.agent.started'] },
          { id: 'crm', events: ['sites.form.submitted', 'crm.Lead', 'crm'] },
        ],
        handlers: [],
        agentEvents: [],
      })
    ).toEqual([
      "kit: event 'kit.agent.started' is in the core kit. namespace",
      "crm: event 'sites.form.submitted' must start with 'crm.'",
      "crm: event 'sites.form.submitted' is already declared by sites",
      "crm: event 'crm.Lead' must be lower-case dot-separated segments after 'crm.'",
      "crm: event 'crm' must start with 'crm.'",
    ])
  })

  it('refuses a handler, trigger or binding on an undeclared event, and a bad or doubled name', () => {
    expect(
      eventDeclarationIssues({
        declared,
        handlers: [
          { owner: 'crm', event: 'sites.form.sent', name: 'make-lead' },
          { owner: 'crm', event: 'sites.form.submitted', name: 'make-lead' },
          { owner: 'app', event: 'crm.lead.created', name: 'Notify Sales' },
        ],
        agentEvents: [{ agentKey: 'crm.qualify', event: 'crm.lead.made', kind: 'bindable' }],
      })
    ).toEqual([
      "crm: handler 'make-lead' subscribes to undeclared event 'sites.form.sent'",
      "crm: handler name 'make-lead' is used twice",
      "app: handler name 'Notify Sales' must match ^[a-z][a-z0-9-]*$",
      "agent crm.qualify: bindable names undeclared event 'crm.lead.made'",
    ])
  })

  it('refuses a binding on an agent only its unit starts (startedBy: unit)', () => {
    expect(
      eventDeclarationIssues({
        declared,
        handlers: [],
        agentEvents: [
          {
            agentKey: 'crm.score',
            event: 'sites.form.submitted',
            kind: 'bindable',
            unitOnly: true,
          },
          { agentKey: 'crm.score', event: 'sites.form.submitted', kind: 'trigger', unitOnly: true },
        ],
      })
    ).toEqual([
      "agent crm.score: bindable on 'sites.form.submitted', but startedBy: 'unit' — a binding lets a form's stored choice start it; drop one",
    ])
  })
})

describe('sso policy', () => {
  // The policy receives the db opaquely; these fixtures never touch it.
  const db = {} as Database
  const cfg = loadConfig(createTestEnv({ BOOTSTRAP_ADMIN_EMAILS: 'root@acme.test' }))
  const sso = { id: 'sso', label: 'Acme SSO', startPath: '/api/hooks/acme/sso' }
  const silent = { warn: () => {}, error: () => {} }
  const claims = (domain: string, methodId = 'sso') => ({
    shared: { id: 'acme' },
    loginMethods: () => [sso],
    ssoPolicy: async (_db: Database, email: string) =>
      email.endsWith(`@${domain}`) ? { required: true as const, methodId, label: 'Acme' } : null,
  })
  const other = { shared: { id: 'other' }, ssoPolicy: async () => null }
  const throws = {
    shared: { id: 'broken' },
    ssoPolicy: async () => {
      throw new Error('connection table missing')
    },
  }

  it('a claimed domain is required, routed to the namespaced method; anything else is not', async () => {
    const plugins = [other, claims('acme.test')]
    const decision = await evaluateSsoPolicy(plugins, db, cfg, 'Jane@ACME.test', silent)
    expect(decision).toEqual({
      required: true,
      claims: [{ pluginId: 'acme', method: 'acme:sso', label: 'Acme' }],
      method: 'acme:sso',
      label: 'Acme',
    })
    expect(await evaluateSsoPolicy(plugins, db, cfg, 'jane@elsewhere.test', silent)).toEqual({
      required: false,
    })
    expect(await evaluateSsoPolicy([], db, cfg, 'jane@acme.test')).toEqual({ required: false })
  })

  it('refuses every kit method and every OTHER plugin; lets the claiming plugin through', async () => {
    const decision = await evaluateSsoPolicy([claims('acme.test')], db, cfg, 'j@acme.test')
    expect(ssoAllows(decision, 'core')).toBe(false)
    expect(ssoAllows(decision, { pluginId: 'other' })).toBe(false)
    expect(ssoAllows(decision, { pluginId: 'acme' })).toBe(true)
    const open = await evaluateSsoPolicy([claims('acme.test')], db, cfg, 'j@x.test')
    expect(ssoAllows(open, 'core')).toBe(true)
  })

  const onConnection = (domain: string, connectionId: string) => ({
    shared: { id: 'acme' },
    loginMethods: () => [sso],
    ssoPolicy: async (_db: Database, email: string) =>
      email.endsWith(`@${domain}`)
        ? { required: true as const, methodId: 'sso', connectionId }
        : null,
  })

  it('a claim that names a connection is satisfied only by a sign-in through that connection', async () => {
    const decision = await evaluateSsoPolicy(
      [onConnection('acme.test', 'conn-a')],
      db,
      cfg,
      'j@acme.test'
    )
    expect(ssoAllows(decision, { pluginId: 'acme', connectionId: 'conn-a' })).toBe(true)
    expect(ssoAllows(decision, { pluginId: 'acme', connectionId: 'conn-b' })).toBe(false)
    expect(ssoAllows(decision, { pluginId: 'acme' })).toBe(false)
  })

  it('every address of the sign-in must be claimed by the connection signing in', async () => {
    const plugins = [
      onConnection('a.test', 'conn-a'),
      { ...onConnection('b.test', 'conn-b'), shared: { id: 'acme' } },
    ]
    const both = await evaluateSsoPolicyForAll(plugins, db, cfg, ['j@a.test', 'j@b.test'], silent)
    expect(ssoAllows(both, { pluginId: 'acme', connectionId: 'conn-a' })).toBe(false)
    expect(ssoAllows(both, { pluginId: 'acme', connectionId: 'conn-b' })).toBe(false)
    const one = await evaluateSsoPolicyForAll(plugins, db, cfg, ['j@a.test'], silent)
    expect(ssoAllows(one, { pluginId: 'acme', connectionId: 'conn-a' })).toBe(true)
  })

  it('a policy that throws fails closed for that email, attributed to the plugin that threw', async () => {
    const errors: unknown[] = []
    const decision = await evaluateSsoPolicy([throws], db, cfg, 'j@x.test', {
      warn: () => {},
      error: (...args: unknown[]) => errors.push(args),
    })
    expect(decision).toEqual({
      required: true,
      claims: [{ pluginId: 'broken', method: null, failed: true }],
      method: null,
    })
    expect(errors).toHaveLength(1)
    expect(ssoAllows(decision, 'core')).toBe(false)
    expect(ssoAllows(decision, { pluginId: 'acme' })).toBe(false)
    // A plugin's own IdP is not blocked by its own failure to answer.
    expect(ssoAllows(decision, { pluginId: 'broken' })).toBe(true)
  })

  it('a malformed answer also fails closed; an undeclared method keeps the rule and drops the hint', async () => {
    const malformed = { shared: { id: 'odd' }, ssoPolicy: async () => ({ required: 'yes' }) }
    const bad = await evaluateSsoPolicy([malformed as any], db, cfg, 'j@x.test', silent)
    expect(bad).toMatchObject({ required: true, method: null })
    const undeclared = await evaluateSsoPolicy(
      [claims('acme.test', 'nope')],
      db,
      cfg,
      'j@acme.test',
      silent
    )
    expect(undeclared).toMatchObject({ required: true, method: null })
  })

  it('BOOTSTRAP_ADMIN_EMAILS are exempt (break-glass), even from a throwing policy', async () => {
    const plugins = [claims('acme.test'), throws]
    expect(await evaluateSsoPolicy(plugins, db, cfg, 'ROOT@acme.test', silent)).toEqual({
      required: false,
      bypassed: 'bootstrap_admin',
    })
  })

  it('checks every distinct address of a sign-in once each', async () => {
    let calls = 0
    const counting = {
      ...claims('acme.test'),
      ssoPolicy: async (d: Database, e: string) => {
        calls++
        return claims('acme.test').ssoPolicy(d, e)
      },
    }
    const linked = await evaluateSsoPolicyForAll(
      [counting],
      db,
      cfg,
      ['jane@gmail.test', 'JANE@acme.test', null, 'jane@gmail.test'],
      silent
    )
    expect(calls).toBe(2)
    expect(linked).toMatchObject({ required: true, method: 'acme:sso' })
  })

  it('redirects to /login with the method and never the label', async () => {
    const decision = await evaluateSsoPolicy([claims('acme.test')], db, cfg, 'j@acme.test')
    expect(ssoRequiredLoginPath(decision, { returnUrl: '/invite/abc' })).toBe(
      '/login?error=sso_required&method=acme%3Asso&returnUrl=%2Finvite%2Fabc'
    )
    expect(ssoRequiredLoginPath({ required: false }, { returnUrl: '/' })).toBe(
      '/login?error=sso_required'
    )
  })
})

describe('the plugin boundary', () => {
  it('reads a path as belonging to a plugin, and a barrel as belonging to none', () => {
    expect(pluginIdOfPath('apps/web/src/plugins/orders/api/routes.ts')).toBe('orders')
    expect(pluginIdOfPath('packages/shared/src/plugins/orders/index.ts')).toBe('orders')
    expect(pluginIdOfPath('apps/web/src/plugins/server.ts')).toBeNull()
    // The sixth barrel, added with worker-exports: without it this file reads as a plugin
    // called 'worker-exports', and its own line reads as a deep import into one.
    expect(pluginIdOfPath('apps/web/src/plugins/worker-exports.ts')).toBeNull()
    // An import specifier carries no extension, which is the spelling that used to read as a plugin
    // called "index".
    expect(pluginIdOfPath('packages/shared/src/plugins/index')).toBeNull()
    expect(pluginIdOfPath('apps/web/src/api/index.ts')).toBeNull()
  })

  it('knows the four published entries', () => {
    expect(isPluginEntry('apps/web/src/plugins/orders/index.ts')).toBe(true)
    expect(isPluginEntry('apps/web/src/plugins/orders/ui/index.ts')).toBe(true)
    expect(isPluginEntry('packages/shared/src/plugins/orders/index.ts')).toBe(true)
    expect(isPluginEntry('apps/cli/src/plugins/orders/index.ts')).toBe(true)
    expect(isPluginEntry('apps/web/src/plugins/orders/ui/pages/List.tsx')).toBe(false)
  })

  it('refuses a deep import from core, and from another plugin', () => {
    expect(
      deepImportIssue('apps/web/src/ui/pages/Home.tsx', '@/plugins/orders/ui/pages/List')
    ).toMatch(/reach a plugin only through its entry/)
    expect(
      deepImportIssue('apps/web/src/plugins/billing/api/routes.ts', '../../orders/api/service')
    ).toMatch(/orders/)
  })

  it('allows a plugin its own files, the entries, and the barrel lines', () => {
    expect(deepImportIssue('apps/web/src/plugins/orders/api/routes.ts', './service')).toBeNull()
    expect(deepImportIssue('apps/web/src/api/index.ts', '@/plugins/orders')).toBeNull()
    expect(deepImportIssue('apps/web/src/ui/App.tsx', '@/plugins/orders/ui')).toBeNull()
    // The schema barrel names a plugin's inner file by design — that line IS the installation.
    expect(deepImportIssue('apps/web/src/plugins/schema.ts', './orders/db/schema')).toBeNull()
    expect(
      deepImportIssue('apps/web/src/plugins/worker-exports.ts', './orders/worker-exports')
    ).toBeNull()
  })
})

describe('a plugin or kit code built as a workspace package (packages/plugin-*, packages/kit-*)', () => {
  const PKG_ROUTE = 'packages/plugin-orders/src/api/routes.ts'

  it('is the same plugin, reached only through its entries', () => {
    expect(isPluginFile(PKG_ROUTE)).toBe(true)
    // A package's entries are its public subpaths, whichever it has: the fixed shape, not two files.
    for (const entry of [
      'server.ts',
      'public.ts',
      'ui/index.ts',
      'ui/public.ts',
      'contracts/index.ts',
      'schema/index.ts',
      'cli/index.ts',
      'worker.ts',
      'testing.ts',
    ]) {
      expect(isPluginEntry(`packages/plugin-orders/src/${entry}`), entry).toBe(true)
    }
    expect(isPluginEntry('packages/plugin-orders/src/api/routes.ts')).toBe(false)
    expect(isPluginEntry('packages/plugin-orders/src/services/orders.ts')).toBe(false)
    expect(
      deepImportIssue('apps/web/src/plugins/server.ts', '@rocketflare/plugin-orders/contracts')
    ).toBeNull()
    expect(
      deepImportIssue('apps/web/tests/api/orders.test.ts', '@rocketflare/plugin-orders/contracts')
    ).toBeNull()
    expect(
      deepImportIssue('apps/web/src/ui/pages/Home.tsx', '@rocketflare/plugin-orders/api/routes')
    ).toMatch(/reach a plugin only through its entry/)
    expect(deepImportIssue('apps/web/src/ui/App.tsx', '@rocketflare/plugin-orders/ui')).toBeNull()
    expect(deepImportIssue(PKG_ROUTE, './service')).toBeNull()
    // A subpath of the plugin's own (`./engine`, which `plugin check` allows when the plugin's own
    // files import it) is no entry: its scaffold may import it, another unit may not.
    expect(isPluginEntry('packages/plugin-orders/src/engine.ts')).toBe(false)
    expect(
      deepImportIssue('apps/web/src/plugins/orders/server.ts', '@rocketflare/plugin-orders/engine')
    ).toBeNull()
    expect(
      deepImportIssue('apps/web/src/ui/pages/Home.tsx', '@rocketflare/plugin-orders/engine')
    ).toMatch(/reach a plugin only through its entry/)
    // Nor is the app of its own it brought anybody else's: only that folder, by its whole name.
    expect(
      deepImportIssue('apps/orders/src/app/index.tsx', '@rocketflare/plugin-orders/engine')
    ).toBeNull()
    for (const other of [
      'apps/orders-admin/index.ts',
      'apps/billing/index.ts',
      'apps/cli/src/index.ts',
    ]) {
      expect(deepImportIssue(other, '@rocketflare/plugin-orders/engine')).toMatch(
        /reach a plugin only through its entry/
      )
    }
  })

  it('reaches the kit only through a declared package, never another kit package', () => {
    expect(pluginImportIssue(PKG_ROUTE, '@rocketflare/kit-core/members/list')).toMatch(
      /replace with/
    )
    expect(
      pluginImportIssue('apps/web/src/plugins/orders/api/routes.ts', '@rocketflare/kit-core')
    ).toMatch(/replace with/)
    expect(pluginImportIssue(PKG_ROUTE, '@rocketflare/kit-sdk')).toBeNull()
    expect(pluginImportIssue(PKG_ROUTE, '@rocketflare/kit-contracts/pagination')).toBeNull()
    expect(pluginImportIssue(PKG_ROUTE, '@rocketflare/kit-testkit/integration')).toBeNull()
    expect(pluginImportIssue(PKG_ROUTE, 'drizzle-orm')).toBeNull()
  })

  it('lets only its registry file name the registry modules it augments', () => {
    const REGISTRY = 'packages/plugin-orders/src/registry.test-d.ts'
    expect(pluginImportIssue(REGISTRY, '@rocketflare/kit-core/db/client')).toBeNull()
    expect(pluginImportIssue(REGISTRY, '@rocketflare/kit-core/config/registry')).toBeNull()
    expect(pluginImportIssue(REGISTRY, '@rocketflare/kit-contracts/registry/registry')).toBeNull()
    expect(pluginImportIssue(REGISTRY, '@rocketflare/kit-core/members/list')).toMatch(
      /replace with/
    )
    expect(pluginImportIssue(PKG_ROUTE, '@rocketflare/kit-core/db/client')).toMatch(/replace with/)
  })
})

describe('a plugin UI entry', () => {
  const good = `
    import { lazy } from 'react'
    import { CubeIcon } from '@heroicons/react/24/outline'
    import { ordersShared } from '@rocketflare/shared/plugins/orders/index'
    import type { UiPlugin } from '@rocketflare/kit-sdk/plugin-types'
    const OrdersPage = lazy(() => import('./pages/OrdersPage'))
    export const ordersUi: UiPlugin = { shared: ordersShared, routes: [{ path: '/orders', Component: OrdersPage }] }
  `

  it('passes when it only wires things up', () => {
    expect(uiEntryIssues('ui.ts', good)).toEqual([])
  })

  it('catches a page imported statically — the whole reason for the rule', () => {
    const bad = good.replace(
      "const OrdersPage = lazy(() => import('./pages/OrdersPage'))",
      "import OrdersPage from './pages/OrdersPage'"
    )
    expect(uiEntryIssues('ui.ts', bad)).toHaveLength(1)
    expect(uiEntryIssues('ui.ts', bad)[0]).toMatch(/main bundle/)
  })

  it("lets a Home card or header item give its code as a slot's loader", () => {
    const withCard = good.replace(
      'export const ordersUi',
      "const homeCards = [{ id: 'open', load: () => import('./ui/home/OpenOrders') }]\nexport const ordersUi"
    )
    expect(uiEntryIssues('ui.ts', withCard)).toEqual([])
  })

  it('catches a dynamic import that is not a lazy component', () => {
    const bad = `${good}\nconst mod = await import('./pages/Other')`
    expect(uiEntryIssues('ui.ts', bad).join()).toMatch(/lazy\(\(\) => import/)
  })

  it("lets an assembly import its own package's engine UI half and contracts, and nothing else of it", () => {
    const assembly = `
      import { lazy } from 'react'
      import { ORDERS_FLAG } from '@rocketflare/plugin-orders/contracts'
      import { ordersUiEngine } from '@rocketflare/plugin-orders/ui'
      const OrdersPage = lazy(() => import('./ui/pages/OrdersPage'))
    `
    expect(uiEntryIssues('ui.ts', assembly)).toEqual([])
    expect(
      uiEntryIssues('ui.ts', `import { x } from '@rocketflare/plugin-orders/server'\n${assembly}`)
    ).toHaveLength(1)
    expect(
      uiEntryIssues(
        'ui.ts',
        `import { x } from '@rocketflare/plugin-orders/ui/public'\n${assembly}`
      )
    ).toHaveLength(1)
  })

  it('catches a heavy dependency, and lets a type-only import of one through', () => {
    expect(uiEntryIssues('ui.ts', `import { Chart } from 'recharts'\n${good}`)).toHaveLength(1)
    expect(uiEntryIssues('ui.ts', `import type { Chart } from 'recharts'\n${good}`)).toEqual([])
  })
})

describe('the plugin import rule', () => {
  const ROUTE = 'apps/web/src/plugins/orders/api/routes.ts'
  const TABLE = 'apps/web/src/plugins/orders/db/schema/orders.ts'

  it('names entries that all exist on disk', () => {
    // Vacuous the day an entry is renamed: the rule would then pass everything it used to catch.
    for (const entry of DECLARED_ENTRIES) {
      const candidates = [`${entry}.ts`, `${entry}/index.ts`, entry]
      expect(
        candidates.some(c => existsSync(path.join(REPO_ROOT, c))),
        entry
      ).toBe(true)
    }
  })

  it('passes a declared entry, in every spelling', () => {
    expect(pluginImportIssue(ROUTE, '@rocketflare/kit-sdk')).toBeNull()
    expect(pluginImportIssue(ROUTE, '@rocketflare/kit-sdk/http')).toBeNull()
    expect(pluginImportIssue(TABLE, '@rocketflare/kit-sdk/schema-symbols')).toBeNull()
    expect(pluginImportIssue(ROUTE, '@rocketflare/kit-contracts/plugins/api')).toBeNull()
    expect(pluginImportIssue(ROUTE, '@rocketflare/shared/pagination')).toBeNull()
    expect(
      pluginImportIssue('apps/web/src/plugins/orders/ui/index.ts', '@rocketflare/kit-sdk/ui-wiring')
    ).toBeNull()
    expect(
      pluginImportIssue('apps/cli/src/plugins/orders/index.ts', '@rocketflare/kit-cli/plugins/api')
    ).toBeNull()
  })

  it('refuses the app paths a plugin imported before 1.0', () => {
    expect(pluginImportIssue(ROUTE, '@/plugins/api')).not.toBeNull()
    expect(pluginImportIssue(TABLE, '../../../../db/schema/kit')).not.toBeNull()
  })

  it('leaves third-party packages and the plugin’s own files alone', () => {
    // The rule is about coupling to kit INTERNALS, not about dependencies.
    expect(pluginImportIssue(ROUTE, 'zod')).toBeNull()
    expect(pluginImportIssue(ROUTE, 'drizzle-orm')).toBeNull()
    expect(pluginImportIssue(ROUTE, 'react')).toBeNull()
    expect(pluginImportIssue(ROUTE, './service')).toBeNull()
    expect(pluginImportIssue(ROUTE, '../shared')).toBeNull()
  })

  it('lets a plugin import its OWN host files, @/host/<id>/…, and no other plugin’s', () => {
    // `hostFiles` seeds `apps/web/src/host/<id>/` for the developer; the plugin reads it back.
    expect(pluginImportIssue(ROUTE, '@/host/orders/content.generated')).toBeNull()
    expect(
      pluginImportIssue('apps/web/src/plugins/orders/ui/pages/Guide.tsx', '@/host/orders/a/b')
    ).toBeNull()
    expect(pluginImportIssue(ROUTE, '../../../host/orders/content.generated')).toBeNull()
    expect(pluginImportIssue(ROUTE, '@/host/billing/content.generated', 3)).toBe(
      "routes.ts:3 imports '@/host/billing/content.generated' — a plugin imports only its own host files, '@/host/orders/…'"
    )
    expect(pluginImportIssue(ROUTE, '@/host')).not.toBeNull()
    expect(pluginImportIssue(ROUTE, '@/kit')).not.toBeNull()
  })

  it('opens a domain’s entries to the plugin’s app/ folder and its tests’ support/, and no more', () => {
    const APP = 'apps/web/src/plugins/orders/app/index.ts'
    const SUPPORT = 'apps/web/src/plugins/orders/tests/api/routes/support/cases.ts'
    for (const entry of ['@/hr/public', '@/hr/blocks', '@/hr/blocks/index']) {
      expect(pluginImportIssue(APP, entry), entry).toBeNull()
      expect(pluginImportIssue(SUPPORT, entry), entry).toBeNull()
      expect(pluginImportIssue(ROUTE, entry), entry).toMatch(/replace with/)
      expect(pluginImportIssue('packages/plugin-orders/src/app/x.ts', entry)).toMatch(
        /replace with/
      )
    }
    expect(pluginImportIssue(APP, '../../../hr/public')).toBeNull()
    expect(pluginImportIssue(SUPPORT, '../../../../../../../tests/hr/support/people')).toBeNull()
    expect(pluginImportIssue(APP, '../../../../tests/hr/support/people')).not.toBeNull()
    for (const deep of [
      '@/hr/server/leave',
      '@/hr/db/schema',
      '@/hr/blocks/team',
      '@/hr/ui/public',
    ]) {
      expect(pluginImportIssue(APP, deep, 4), deep).toBe(
        `index.ts:4 imports '${deep}' — a plugin's app/ folder reaches the domain 'hr' only through ` +
          "'@/hr/public' and '@/hr/blocks' (and '@rocketflare/shared/hr/index'): export what you need from one of them"
      )
    }
    // A kit folder of the app is no domain, whatever its file is called.
    for (const kit of ['@/api/public', '@/ui/blocks', '@/units/public']) {
      expect(pluginImportIssue(APP, kit), kit).not.toBeNull()
    }
    // A dynamic import and a type-level one are held to it too.
    const read = () =>
      "const f = () => import('@/hr/server/leave')\ntype T = typeof import('@/hr/public')\n"
    expect(pluginImportFindings([APP], read).map(f => f.line)).toEqual([1])
  })

  it('says nothing about a core file — this guards ONE direction', () => {
    // `deepImportIssue` owns core→plugin and plugin→plugin; this owns plugin→core.
    expect(pluginImportIssue('apps/web/src/api/index.ts', '@/api/services/jobs')).toBeNull()
  })

  it('refuses a kit internal, and the message carries the EDIT', () => {
    // The whole point: an install is performed by an agent, and a diagnostic that says only what
    // is wrong gives one nothing to do.
    expect(pluginImportIssue(TABLE, '../../../../db/schema/rls', 4)).toBe(
      "orders.ts:4 imports '../../../../db/schema/rls' — replace with: " +
        "import { tenantIsolation } from '@rocketflare/kit-sdk/schema-symbols'"
    )
    expect(pluginImportIssue(ROUTE, '@/api/services/jobs', 9)).toMatch(/ctx\.enqueue\(input\)/)
    expect(pluginImportIssue(ROUTE, '@/api/utils/routes/route-helpers')).toMatch(/requestCtx\(c\)/)
    expect(pluginImportIssue(ROUTE, '@/api/middleware/permissions')).toMatch(/ctx\.guard/)
    expect(pluginImportIssue(ROUTE, '@/api/utils/core/errors')).toMatch(/ctx\.notFound/)
    expect(
      pluginImportIssue('apps/web/src/plugins/orders/ui/pages/List.tsx', '@/ui/components/shared')
    ).toContain('@rocketflare/kit-sdk/ui-kit')
  })

  it('falls back to naming the entry when it has no better suggestion', () => {
    expect(pluginImportIssue(ROUTE, '@/api/routes/members')).toContain("'@rocketflare/kit-sdk'")
  })

  it('covers a plugin’s tests as well as its source', () => {
    const TEST = 'apps/web/src/plugins/orders/tests/api/orders.test.ts'
    expect(isPluginFile(ROUTE)).toBe(true)
    expect(isPluginFile(TEST)).toBe(true)
    expect(isPluginFile('apps/web/src/api/index.ts')).toBe(false)

    // The climb into the host's test tree is what `@testkit` replaced — and the diagnostic names
    // the entry rather than only the offence.
    // Five levels out of `plugins/<id>/tests/api` is `apps/web/`, which is how a plugin's test
    // actually spelled the climb before `@testkit` existed.
    expect(pluginImportIssue(TEST, '../../../../../tests/mocks/bindings', 7)).toBe(
      "orders.test.ts:7 imports '../../../../../tests/mocks/bindings' — replace with: " +
        "import { createTestEnv, stubs } from '@testkit/integration'"
    )
    expect(pluginImportIssue(TEST, '../../../../../tests/helpers/db')).toMatch(/setupTestDatabase/)
    expect(pluginImportIssue(TEST, '@testkit/integration')).toBeNull()
    expect(pluginImportIssue(TEST, '@testkit/unit')).toBeNull()
  })

  it('refuses the SDK file behind the barrel, the app scripts and a type-level import', () => {
    const TEST = 'apps/web/src/plugins/orders/tests/api/orders.test.ts'
    // `@/plugins/api` is the entry; `@/plugins/api/ai` is the SDK file it re-exports.
    expect(pluginImportIssue(TEST, '@/plugins/api/ai')).toMatch(/replace with/)
    expect(pluginImportIssue(ROUTE, '@/plugins/api/http')).toMatch(/replace with/)
    expect(pluginImportIssue(TEST, '../../../../../scripts/migrate')).toMatch(/replace with/)
    const read = () =>
      "import type { AgentContext } from '@/plugins/api/ai'\ntype Db = typeof import('@/db/client')\n"
    expect(
      pluginImportFindings(['apps/web/src/plugins/sites/tests/api/x.test.ts'], read).map(f => [
        f.specifier,
        f.line,
      ])
    ).toEqual([
      ['@/plugins/api/ai', 1],
      ['@/db/client', 2],
    ])
  })
})

describe('the plugin barrels', () => {
  it('export the same plugins as their `as const` tuples', () => {
    // The tuples and the widened lists are the same objects — A2 derives types from the tuples, so
    // a barrel whose two exports drifted would typecheck and mean nothing.
    expect(SERVER_PLUGINS.length).toBe(serverPlugins.length)
    expect(UI_PLUGINS.length).toBe(uiPlugins.length)
  })
})

// ---- the closed sets, at the type level ---------------------------------------------------------

/**
 * `expectTypeOf` compiles to nothing, so these run in `pnpm typecheck` rather than in vitest — which
 * is where they belong: what they assert is that the derivations survive, not that a function
 * returns the right value.
 *
 * The first half pins the CORE shape (a closed set that quietly widened to `string` would still
 * pass every runtime test in the repo) and the RELATION between it and the installed set: core is
 * always a subset, never wider. It deliberately names no plugin — what `example-feature`
 * contributes is `example-feature`'s claim, and it lives in that plugin's own
 * `tests/config/contracts.test.ts`, which is deleted along with it. A host assertion naming the
 * reference plugin is a host that cannot uninstall it, and uninstalling it is the one thing it is
 * for. The second half is a FICTIONAL plugin, declared exactly as a real one is, showing that keys
 * reach `JobTypeOf` / `AgentKeyOf` / `FeatureKeyOf` without anything being installed for it.
 */
describe('the closed sets a plugin opens', () => {
  it('widen for what is installed', () => {
    // The kit's exact set is `tests/kit-only/contract-builders.test.ts`: an app adds core job types of its
    // own. A plugin may only WIDEN the kit's set — the property the whole "variants are data" change
    // bought. Which types a particular plugin adds is that plugin's own test to make.
    expectTypeOf<CoreJobType>().toMatchTypeOf<JobType>()
    // The envelope narrows per type — what a handler is handed, and the reason `runHandler`'s
    // switch could go: this is the property that switch existed to provide.
    expectTypeOf<JobOf<'chat.compact'>['payload']['conversationId']>().toEqualTypeOf<string>()
    // The installed agent-key union may only be wider than the kit's own (which keys those are
    // is the app's business: each example agent is a removable surface).
    expectTypeOf<typeof CORE_AGENT_KEYS>().toMatchTypeOf<readonly AgentKey[]>()
    // A plugin's subjects union in beside the kit's; naming one is that plugin's own test.
    expectTypeOf<'Document'>().toMatchTypeOf<Subjects>()
    expectTypeOf(queryKeys.members.all).toEqualTypeOf<readonly ['members']>()
  })

  it('carry a plugin’s own keys through, once one declares them', () => {
    const ordersShared = {
      id: 'orders',
      label: 'Orders',
      agentKeys: ['orders-triage'],
      promptKeys: ['orders-triage'],
      subjects: ['Order'],
      features: {
        'orders-beta': {
          label: 'Orders beta',
          description: 'x',
          defaultState: 'off',
          defaultRolloutUnit: 'tenant',
          environmentGated: false,
        },
      },
      jobs: [
        z.object({ type: z.literal('orders.sync'), payload: z.object({ tenantId: z.string() }) }),
      ],
      events: {
        'orders.order.placed': z.object({ orderId: z.string(), total: z.number() }),
        'orders.order.shipped': z.object({ orderId: z.string() }),
      },
    } as const satisfies SharedPlugin

    type Orders = typeof ordersShared
    expectTypeOf<JobTypeOf<Orders>>().toEqualTypeOf<'orders.sync'>()
    expectTypeOf<AgentKeyOf<Orders>>().toEqualTypeOf<'orders-triage'>()
    expectTypeOf<FeatureKeyOf<Orders>>().toEqualTypeOf<'orders-beta'>()
    // D42: the names a plugin declares, and each one's payload — what types `ctx.emit` and a
    // handler's `event.payload`, so an undeclared name or a wrong field is a compile error.
    expectTypeOf<EventNameOf<Orders>>().toEqualTypeOf<
      'orders.order.placed' | 'orders.order.shipped'
    >()
    expectTypeOf<EventPayloadOf<Orders, 'orders.order.placed'>>().toEqualTypeOf<{
      orderId: string
      total: number
    }>()

    // Two installed plugins with events: the host reads names and payloads across the UNION of
    // their declarations, so one plugin's payload must not collapse to `never` beside another's.
    const invoicesShared = {
      id: 'invoices',
      label: 'Invoices',
      events: { 'invoices.invoice.paid': z.object({ invoiceId: z.string() }) },
    } as const satisfies SharedPlugin
    type Installed = Orders | typeof invoicesShared
    expectTypeOf<EventNameOf<Installed>>().toEqualTypeOf<
      'orders.order.placed' | 'orders.order.shipped' | 'invoices.invoice.paid'
    >()
    expectTypeOf<EventPayloadOf<Installed, 'invoices.invoice.paid'>>().toEqualTypeOf<{
      invoiceId: string
    }>()
    expectTypeOf<EventPayloadOf<Installed, 'orders.order.shipped'>>().toEqualTypeOf<{
      orderId: string
    }>()
    // A union of names (a handler list typed over every event) is the union of their payloads.
    expectTypeOf<
      EventPayloadOf<Installed, 'invoices.invoice.paid' | 'orders.order.shipped'>
    >().toEqualTypeOf<{ invoiceId: string } | { orderId: string }>()
  })
})
