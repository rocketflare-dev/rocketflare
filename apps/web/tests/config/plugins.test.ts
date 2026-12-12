/**
 * The "well-formed plugin" suite.
 *
 * The division of labour: **a plugin tests its behaviour; the host tests that it is a well-formed
 * plugin.** A plugin's own tests live inside its directory and run in this same suite once it is
 * installed. What this file checks is the handful of properties the HOST depends on and which no
 * plugin author can verify for the combination of plugins a particular app has installed:
 *
 *   - ids are namespaces, so two plugins cannot collide and the kit is never one of them;
 *   - query-key roots carry the plugin's id, so one plugin's invalidation cannot wipe another's;
 *   - nothing reaches INTO a plugin except through its published entries, so a plugin's semver
 *     means something;
 *   - a plugin's `ui.ts` imports nothing heavy and reaches its pages only through `lazy()`, so
 *     installing a plugin cannot quietly move its pages into the main bundle;
 *   - the closed sets a plugin opens are still OPEN at the type level (the `expectTypeOf` block at
 *     the end), which is the one property no runtime assertion can reach.
 *
 * Every check is a pure function over strings, exercised here with fixtures AND run over whatever
 * is installed. With no plugins installed the second half is vacuous — which is why the fixtures
 * are not optional: they are what keeps this suite meaningful in the kit itself.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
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
  emailHandlerIssues,
  eventDeclarationIssues,
  headerItemIssues,
  installedPluginAnchors,
  isPluginEntry,
  isPluginFile,
  MAX_UPLOAD_TARGET_BYTES,
  PLUGIN_IMPORT_ENFORCEMENT,
  pluginIdOfPath,
  pluginImportFindings,
  pluginImportIssue,
  publicMountIssues,
  publicMountOptionIssues,
  publicSiteClaims,
  publicSiteIssues,
  queryKeyRootIssues,
  RESERVED_PLUGIN_IDS,
  staticImports,
  uiEntryIssues,
  uploadTargetIssues,
} from '@rocketflare/kit-testkit/fixtures/plugins'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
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
import { AGENTS } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { SERVER_PLUGINS, serverPlugins } from '@/plugins/server'
import { UI_PLUGINS, uiPlugins } from '@/plugins/ui'
import { kitUi } from '@/ui/kit'
import { serverUnits } from '@/units/server'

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
    expect(uiPlugins.flatMap(p => headerItemIssues(p.shared.id, p.header ?? []))).toEqual([])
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

  it('every installed plugin’s policy names one of its own login methods, in development', async () => {
    const dev = loadConfig(createTestEnv({ APP_ENV: 'development' }))
    for (const plugin of serverPlugins) {
      if (!plugin.ssoPolicy) continue
      const declared = new Set((plugin.loginMethods?.(dev) ?? []).map(m => m.id))
      // The reference plugin's probe address; a real plugin's policy answers null for it.
      const answer = await plugin.ssoPolicy(db, 'probe@sso-required.example.test', { config: dev })
      if (answer) expect(declared, plugin.shared.id).toContain(answer.methodId)
    }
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

// ---- the same helpers, against what is actually installed ----------------------------------------

const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(f => /\.tsx?$/.test(f))
  // `git ls-files` reads the INDEX, so a file deleted on disk and not yet staged is still listed.
  // `pnpm plugin remove --apply` deletes three directories and the gate runs BEFORE any `git add`,
  // so without this filter the scan dies with ENOENT on a file the tool correctly removed.
  .filter(f => existsSync(path.join(REPO_ROOT, f)))

describe('installed plugins', () => {
  it('the barrels agree on what is installed', () => {
    // A plugin may ship only a UI half or only a server half, so these are not equal sets — but an
    // id in either barrel must be a legal id, and must appear at most once in each.
    for (const barrel of [serverPlugins, uiPlugins]) {
      const ids = barrel.map(p => p.shared.id)
      expect(new Set(ids).size, ids.join(', ')).toBe(ids.length)
      for (const id of ids) {
        expect(isPluginId(id), id).toBe(true)
        expect(RESERVED_PLUGIN_IDS.has(id), `${id} is a barrel filename`).toBe(false)
      }
    }
    // The `as const` tuples and the widened lists are the same objects — A2 derives types from the
    // tuples, so a barrel whose two exports drifted would typecheck and mean nothing.
    expect(SERVER_PLUGINS.length).toBe(serverPlugins.length)
    expect(UI_PLUGINS.length).toBe(uiPlugins.length)
  })

  it('declares no API prefix or mount that collides with another plugin', () => {
    // Deduped WITHIN a plugin first, because both repetitions are normal and neither is a
    // collision: a prefix outside `/api` has to appear in `mounts` (the router) AND in
    // `apiPrefixes` (the SPA catch-all, the parity test, `run_worker_first`), and one router may be
    // mounted at two prefixes — the analytics plugin's `/cubejs-api` and `/mcp` are both
    // (drizzle-cube's adapter registers absolute paths). What must never happen is TWO plugins
    // claiming one prefix, because Hono matches in registration order and the loser is invisible.
    const claimed = serverPlugins.flatMap(p => [
      ...new Set([
        ...(p.apiPrefixes ?? []),
        ...(p.mounts ?? []).map(m => m[0]),
        ...(p.publicMounts ?? []).map(m => m[0]),
        ...(p.outsideMounts ?? []).map(m => m.path),
      ]),
    ])
    expect(new Set(claimed).size, claimed.join(', ')).toBe(claimed.length)
  })

  it('declares each outside mount with a reason, clear of every other unit', () => {
    // The kit's own routes are checked when the app is built (`createApp`), which every API test
    // does; here, the plugins against one another.
    const units = serverPlugins.map(p => ({ ...p, id: p.shared.id }))
    expect(outsideMountProblems(units, [])).toEqual([])
  })

  it('mounts its public routes only under /api/hooks/<id>', () => {
    const issues = serverPlugins.flatMap(p =>
      publicMountIssues(
        p.shared.id,
        (p.publicMounts ?? []).map(m => m[0]),
        (p.mounts ?? []).map(m => m[0])
      )
    )
    expect(issues).toEqual([])
  })

  it('declares upload targets under its own id, each once, within a single PUT', () => {
    expect(uploadTargetIssues('orders', [{ id: 'orders.receipt', maxBytes: 1024 }])).toEqual([])
    expect(uploadTargetIssues('orders', [{ id: 'avatars', maxBytes: 1 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'billing.receipt', maxBytes: 1 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.a.b', maxBytes: 1 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.Receipt', maxBytes: 1 }])).toHaveLength(1)
    expect(
      uploadTargetIssues('orders', [
        { id: 'orders.receipt', maxBytes: 1 },
        { id: 'orders.receipt', maxBytes: 1 },
      ])
    ).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.receipt', maxBytes: 0 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.receipt', maxBytes: 1.5 }])).toHaveLength(1)
    expect(
      uploadTargetIssues('orders', [
        { id: 'orders.receipt', maxBytes: MAX_UPLOAD_TARGET_BYTES + 1 },
      ])
    ).toHaveLength(1)
    expect(serverPlugins.flatMap(p => uploadTargetIssues(p.shared.id, p.uploadTargets))).toEqual([])
  })

  it('declares public-mount guards within the host ceilings (the app’s PUBLIC_BODY_MAX_BYTES)', () => {
    const ceiling = loadConfig(createTestEnv()).PUBLIC_BODY_MAX_BYTES
    const issues = serverPlugins.flatMap(p => [
      ...(p.publicMounts ?? []).flatMap(([prefix, , options]) =>
        publicMountOptionIssues(p.shared.id, prefix, options, ceiling)
      ),
      // A public outside mount takes the same guards.
      ...(p.outsideMounts ?? []).flatMap(m =>
        m.access === 'public' ? publicMountOptionIssues(p.shared.id, m.path, m, ceiling) : []
      ),
    ])
    expect(issues).toEqual([])
  })

  it('claims only well-formed public site hosts, forms and CSP sources', () => {
    const cfg = loadConfig(createTestEnv())
    expect(
      publicSiteIssues(
        publicSiteClaims(serverPlugins, cfg),
        new URL(cfg.APP_URL).hostname,
        cfg.PUBLIC_BODY_MAX_BYTES
      )
    ).toEqual([])
  })

  it('claims each inbound email local part at most once', () => {
    const issues = emailHandlerIssues(
      serverPlugins.map(p => ({
        id: p.shared.id,
        localParts: (p.emailHandlers ?? []).map(h => h.localPart),
      }))
    )
    expect(issues).toEqual([])
    // The rule itself, on a fixture: a kit with no email plugin installed proves nothing above.
    expect(
      emailHandlerIssues([
        { id: 'a', localParts: ['receipts', '*'] },
        { id: 'b', localParts: ['receipts', 'Bills', 'x+y', '*'] },
      ])
    ).toEqual([
      "b: email local part 'receipts' is already handled by a",
      "b: email local part 'Bills' must be lower-case with no '+', '@' or space",
      "b: email local part 'x+y' must be lower-case with no '+', '@' or space",
      "b: email local part '*' is already handled by a",
    ])
  })

  // Over every unit, not only plugins: an agent's trigger may name a domain's event, and a domain
  // handles another unit's events exactly as a plugin does.
  it('declares its events under its own id, once, and subscribes only to declared ones', () => {
    const issues = eventDeclarationIssues({
      declared: serverUnits.map(u => ({
        id: u.id,
        events: Object.keys(u.shared.events ?? {}),
      })),
      handlers: serverUnits.flatMap(u =>
        (u.eventHandlers ?? []).map(h => ({ owner: u.id, event: h.event, name: h.name }))
      ),
      agentEvents: Object.values(AGENTS).flatMap(a => [
        ...(a.triggers ?? []).map(t => ({
          agentKey: a.meta.key,
          event: t.event,
          kind: 'trigger' as const,
        })),
        ...(a.bindable ?? []).map(b => ({
          agentKey: a.meta.key,
          event: b.event,
          kind: 'bindable' as const,
          unitOnly: a.meta.startedBy === 'unit',
        })),
      ]),
    })
    expect(issues).toEqual([])
  })

  it('lists in plugin.json "events" exactly the events its shared entry declares', () => {
    const anchors = installedPluginAnchors(REPO_ROOT)
    for (const plugin of serverPlugins) {
      const recorded = anchors.get(plugin.shared.id)
      // A plugin the barrels wire is installed, so its surface names its manifest: tree or package.
      expect(recorded, plugin.shared.id).toBeDefined()
      const anchor = path.join(REPO_ROOT, recorded as string)
      const manifest = JSON.parse(readFileSync(anchor, 'utf8')) as { events?: string[] }
      expect([...(manifest.events ?? [])].sort(), plugin.shared.id).toEqual(
        Object.keys(plugin.shared.events ?? {}).sort()
      )
    }
  })

  it('namespaces every query-key root it declares', () => {
    const issues = uiPlugins.flatMap(p =>
      queryKeyRootIssues(p.shared.id, Object.keys(p.queryKeys ?? {}))
    )
    expect(issues).toEqual([])
  })

  it('is never reached past its published entry', () => {
    const issues: string[] = []
    for (const file of tracked) {
      const source = readFileSync(path.join(REPO_ROOT, file), 'utf8')
      for (const { specifier } of staticImports(source)) {
        const issue = deepImportIssue(file, specifier)
        if (issue) issues.push(issue)
      }
    }
    expect(issues).toEqual([])
  })

  it('keeps the feature resolver off the barrel, which reads plugins before createRouter exists', () => {
    const file = kitFile('kit-core/features/internal/resolve')
    const targets = staticImports(readFileSync(path.join(REPO_ROOT, file), 'utf8')).map(i =>
      importTarget(file, i.specifier)
    )
    expect(targets).not.toContain('apps/web/src/plugins/server.ts')
  })

  it('keeps every UI entry free of pages and heavy dependencies', () => {
    const indexes = tracked.filter(
      f => pluginIdOfPath(f) !== null && /\/(ui\.ts|ui\/index\.ts)$/.test(f)
    )
    // A plugin that sorts its files declares its UI MOUNT (`scaffold.mounts.ui`): the route table
    // its entry imports statically, so it ships in the main bundle under the same rule. A plugin
    // with a UI ASSEMBLY (`scaffold.assembly.ui`, its `ui.ts`) ships the assembly and the engine
    // files it imports statically (a tree plugin's `ui/engine.ts`) in the main bundle: the same rule for each.
    const anchors = installedPluginAnchors(REPO_ROOT)
    const manifests = [...new Set(indexes.map(f => anchors.get(pluginIdOfPath(f) as string)))]
      .filter((f): f is string => typeof f === 'string')
      .filter(f => existsSync(path.join(REPO_ROOT, f)))
    const scaffolds = manifests.map(
      f => JSON.parse(readFileSync(path.join(REPO_ROOT, f), 'utf8'))?.scaffold
    )
    const mounts = scaffolds
      .map(s => s?.mounts?.ui)
      .filter((f): f is string => typeof f === 'string' && tracked.includes(f))
    const assembled = scaffolds
      .map(s => s?.assembly?.ui)
      .filter((f): f is string => typeof f === 'string' && tracked.includes(f))
      .flatMap(f =>
        staticImports(readFileSync(path.join(REPO_ROOT, f), 'utf8'))
          .filter(i => !i.typeOnly && i.specifier.startsWith('.'))
          .map(i => importTarget(f, i.specifier))
          .filter((t): t is string => typeof t === 'string' && tracked.includes(t))
      )
    const entries = [...new Set([...indexes, ...mounts, ...assembled])]
    const issues = entries.flatMap(f =>
      uiEntryIssues(f, readFileSync(path.join(REPO_ROOT, f), 'utf8'))
    )
    expect(issues).toEqual([])
  })

  it('reaches the host only through a declared entry', () => {
    /**
     * **One group, and every installed plugin is in it.** The rule used to have two tiers, keyed
     * on a plugin declaring `requires.pluginApi`, because the gate's second pass installed
     * `defaultPlugins` at refs older than the surface. That field is gone — compatibility is
     * measured from a plugin's `uses` against the kit's ledger — and with it the tier, so there is
     * nothing here a released plugin cannot satisfy by being re-exported.
     */
    const issues: string[] = []
    const files = tracked.filter(isPluginFile)
    const read = (file: string) => readFileSync(path.join(REPO_ROOT, file), 'utf8')
    for (const id of new Set(files.map(f => pluginIdOfPath(f) as string))) {
      for (const f of pluginImportFindings(
        files.filter(file => pluginIdOfPath(file) === id),
        read
      ))
        issues.push(f.message)
    }

    if (PLUGIN_IMPORT_ENFORCEMENT !== 'fail') {
      if (issues.length > 0) {
        console.warn(`\nplugin import rule (warn-only):\n${issues.map(i => `  ${i}`).join('\n')}\n`)
      }
      return
    }

    expect(
      issues,
      'A plugin imports only from declared entries and receives everything else as injected ' +
        'context. Each line below carries its replacement.'
    ).toEqual([])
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
    // The kit's exact set is `tests/kit-only/kit-makeup.test.ts`: an app adds core job types of its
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
