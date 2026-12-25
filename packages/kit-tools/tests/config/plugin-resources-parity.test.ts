/**
 * The toml rules for a plugin's platform resources, over fixture plugins: a plugin ships no toml,
 * so what it needs from the platform is declared in its `plugin.json` and written into BOTH of the
 * app's tomls by `pnpm provision cloudflare <env>` — same binding names in both, account-scoped
 * names differing by the staging suffix, no placeholder left at deploy. Then the public-sites
 * worker-first value and hosts var, and the single `[images]` table. The fixture tomls start from
 * the kit's as shipped (`fixtures/wrangler{,.staging}.toml`); what the app's checkout has installed, against its own tomls, is the app's
 * `packages/kit-testkit/checks/config/wrangler-parity.test.ts`. No database.
 */
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import TOML from '@iarna/toml'
import {
  PUBLIC_SITES_WORKER_FIRST,
  workerFirstPatterns,
} from '@rocketflare/kit-core/http/api-prefixes'
import { describe, expect, it } from 'vitest'
import {
  publicSitesProblems,
  PUBLIC_SITES_WORKER_FIRST as WRITTEN_WORKER_FIRST,
} from '../../src/plugins/internal/plugin-lib.mjs'
import {
  domainSiteResources,
  pluginBindingBlocks,
  pluginMigrationBlocks,
  pluginParityIssues,
  pluginResourceList,
  pluginTomlVars,
  siteHostsFromToml,
  validatePluginManifest,
} from '../../src/provision/internal/plugin-resources'
import { patchToml } from '../../src/provision/patch-toml'

type Toml = Record<string, unknown>
type Row = Record<string, unknown>

// The kit's tomls as shipped (unprovisioned), the snapshot `patch-toml.test.ts` reads too: never
// the checkout's, which an app has provisioned or changed.
const WEB_DIR = path.resolve(import.meta.dirname, 'fixtures')
const prod = TOML.parse(fs.readFileSync(path.join(WEB_DIR, 'wrangler.toml'), 'utf8')) as Toml

const get = (obj: unknown, dotted: string): unknown =>
  dotted.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object') return (acc as Row)[key]
    return undefined
  }, obj)

const names = (obj: Toml, section: string, key: string): string[] => {
  const v = get(obj, section)
  return (Array.isArray(v) ? (v as Row[]) : []).map(r => String(r[key])).sort()
}

/**
 * A plugin ships no toml — the two files are the host's, always — so everything it needs from the
 * platform is declared in its `plugin.json` and written into BOTH tomls by
 * `pnpm provision cloudflare <env>`. The rules above then apply to those blocks unchanged: same
 * `binding` name in both files, account-scoped names differing by the `-staging` / `_STAGING`
 * suffix, no `<PLACEHOLDER>` left at deploy time.
 *
 * The kit's one plugin (`example-feature`) declares NOTHING, so asserting only against what is
 * installed would be a test that passes because there is nothing to check. The rule is therefore a
 * pure function exercised against a FIXTURE plugin and fixture tomls built from the kit's shipped
 * files — the same shape an app with a real plugin has. The checkout's own tomls are the kit
 * check `wrangler-parity.test.ts`.
 */
describe('wrangler parity: plugin resources', () => {
  const prodRaw = fs.readFileSync(path.join(WEB_DIR, 'wrangler.toml'), 'utf8')
  const stagingRaw = fs.readFileSync(path.join(WEB_DIR, 'wrangler.staging.toml'), 'utf8')
  const app = String(prod.name)

  const fixture = validatePluginManifest(
    {
      id: 'parity-fixture',
      bindings: [
        { type: 'kv', binding: 'PARITY_FIXTURE_CACHE', name: 'cache' },
        { type: 'queue', binding: 'PARITY_FIXTURE_QUEUE', name: 'jobs', consumer: true },
        { type: 'r2', binding: 'PARITY_FIXTURE_FILES', name: 'files' },
        // The two that graduated with the sixth barrel: a Workflow whose `name` is
        // ACCOUNT-scoped, and a Durable Object whose block is identical in both files but which
        // drags a `[[migrations]]` tag along with it.
        {
          type: 'workflow',
          binding: 'PARITY_FIXTURE_SYNC',
          name: 'sync',
          className: 'ParityFixtureSyncWorkflow',
        },
        {
          type: 'durable_object',
          binding: 'PARITY_FIXTURE_HUB',
          className: 'ParityFixtureHub',
          storage: 'sqlite',
        },
      ],
      crons: ['7 3 * * *'],
      apiPrefixes: ['/parity-fixture-hook'],
      vars: [
        { key: 'PARITY_FIXTURE_MAX_ITEMS', example: '50' },
        { key: 'PARITY_FIXTURE_SECRET', example: '', secret: true },
      ],
    },
    'apps/web/src/plugins/parity-fixture/plugin.json'
  )

  /**
   * Exactly what `applyPluginDeclarations` in packages/kit-tools/bin/provision.ts writes, for one environment —
   * through the SAME builders, so this cannot drift from what provisioning actually does. Only the
   * KV id is substituted, because the test wants to drive both the placeholder and the real-id
   * cases through one helper.
   */
  const provisionedText = (text: string, env: 'production' | 'staging', kvId: string) =>
    patchToml(text, {
      bindings: pluginBindingBlocks(app, [fixture], env).map(b =>
        b.type === 'kv' ? { ...b, id: kvId } : b
      ),
      migrations: pluginMigrationBlocks([fixture]),
      crons: fixture.crons,
      workerFirstPrefixes: fixture.apiPrefixes,
      vars: fixture.vars.filter(v => !v.secret).map(v => ({ key: v.key, value: v.example ?? '' })),
    })

  // The fixture declares no public sites, but the app's real tomls are widened if an installed
  // plugin does, so the setting that follows from that is put back before they are judged.
  const asFixtureSees = (text: string) => {
    const doc = TOML.parse(text) as Toml
    return {
      ...doc,
      assets: { ...(doc.assets as Toml), not_found_handling: 'single-page-application' },
    }
  }

  const docs = (prodKv: string, stagingKv: string) => ({
    production: asFixtureSees(provisionedText(prodRaw, 'production', prodKv)),
    staging: asFixtureSees(provisionedText(stagingRaw, 'staging', stagingKv)),
  })

  // Empty documents, deliberately, rather than the repo’s tomls: these assertions are about what
  // the rule REPORTS, and they must not change meaning in a copy that has real plugins installed.
  const emptyDocs = { production: {}, staging: {} }

  it('unpatched tomls pass the ordinary gate: installed and not yet provisioned is a valid state', () => {
    expect(pluginParityIssues(app, [fixture], emptyDocs)).toEqual([])
  })

  it('under REQUIRE_PROVISIONED every declaration is demanded, in both environments', () => {
    // 5 bindings + 1 non-secret var + the migration tag + 1 cron + 2 run_worker_first patterns, in
    // both files. (The consumer check is not among them: a missing producer stops at one message
    // per binding rather than piling a second on top of it.)
    const issues = pluginParityIssues(app, [fixture], emptyDocs, { requireProvisioned: true })
    expect(issues).toHaveLength(20)
    for (const env of ['production', 'staging'])
      for (const fragment of [
        '[[kv_namespaces]] has no binding "PARITY_FIXTURE_CACHE"',
        '[[queues.producers]] has no binding "PARITY_FIXTURE_QUEUE"',
        '[[r2_buckets]] has no binding "PARITY_FIXTURE_FILES"',
        '[[workflows]] has no binding "PARITY_FIXTURE_SYNC"',
        '[[durable_objects.bindings]] has no binding "PARITY_FIXTURE_HUB"',
        '[[migrations]] has no tag "plugin-parity-fixture-v1"',
        '[vars] is missing "PARITY_FIXTURE_MAX_ITEMS"',
        '[triggers] crons is missing "7 3 * * *"',
        '[assets] run_worker_first is missing "/parity-fixture-hook"',
        '[assets] run_worker_first is missing "/parity-fixture-hook/*"',
      ])
        expect(issues).toContainEqual(expect.stringContaining(`${env}: ${fragment}`))
    // The secret var is NOT a [vars] key — it is a Worker secret (`provision secrets <env>`).
    expect(issues.join('\n')).not.toContain('PARITY_FIXTURE_SECRET')
  })

  it('patched tomls satisfy every rule, in both environments', () => {
    expect(
      pluginParityIssues(
        app,
        [fixture],
        docs('<KV_PARITY_FIXTURE_CACHE_ID>', '<KV_PARITY_FIXTURE_CACHE_STAGING_ID>')
      )
    ).toEqual([])
  })

  it('the account-scoped names differ and carry the staging suffix', () => {
    const d = docs('<KV_PARITY_FIXTURE_CACHE_ID>', '<KV_PARITY_FIXTURE_CACHE_STAGING_ID>') as {
      production: Toml
      staging: Toml
    }
    for (const [section, key] of [
      ['queues.producers', 'queue'],
      ['r2_buckets', 'bucket_name'],
      // A plugin's Workflow name is account-scoped exactly as the kit's is, and for the same
      // reason: the last script to deploy a name owns it, and runs the other environment's
      // instances under its own bindings (docs/DEPLOY.md).
      ['workflows', 'name'],
    ] as const) {
      const p = names(d.production, section, key)
      const s = names(d.staging, section, key)
      expect(s).toHaveLength(p.length)
      for (const name of s) {
        expect(name).toMatch(/-staging$/)
        expect(p).not.toContain(name)
      }
    }
    // The KV namespace has no name in the toml — its account-scoped name is created by
    // cf-provision.sh — so what the two files must not share is the ID.
    expect(get(d.production, 'kv_namespaces')).not.toEqual(get(d.staging, 'kv_namespaces'))
  })

  it('a placeholder id is allowed until REQUIRE_PROVISIONED, and refused then', () => {
    const withPlaceholders = docs(
      '<KV_PARITY_FIXTURE_CACHE_ID>',
      '<KV_PARITY_FIXTURE_CACHE_STAGING_ID>'
    )
    expect(pluginParityIssues(app, [fixture], withPlaceholders)).toEqual([])
    expect(
      pluginParityIssues(app, [fixture], withPlaceholders, { requireProvisioned: true })
    ).toEqual([
      'production: "PARITY_FIXTURE_CACHE" id is still <KV_PARITY_FIXTURE_CACHE_ID>',
      'staging: "PARITY_FIXTURE_CACHE" id is still <KV_PARITY_FIXTURE_CACHE_STAGING_ID>',
    ])
    expect(
      pluginParityIssues(app, [fixture], docs('a'.repeat(32), 'b'.repeat(32)), {
        requireProvisioned: true,
      })
    ).toEqual([])
  })

  it('an environment the app never provisions keeps its placeholder ids, and nothing else', () => {
    const withPlaceholders = docs(
      '<KV_PARITY_FIXTURE_CACHE_ID>',
      '<KV_PARITY_FIXTURE_CACHE_STAGING_ID>'
    )
    expect(
      pluginParityIssues(app, [fixture], withPlaceholders, {
        requireProvisioned: true,
        unprovisioned: ['staging'],
      })
    ).toEqual(['production: "PARITY_FIXTURE_CACHE" id is still <KV_PARITY_FIXTURE_CACHE_ID>'])
    // Every other declaration is still demanded of it: only the ids may wait.
    const issues = pluginParityIssues(app, [fixture], emptyDocs, {
      requireProvisioned: true,
      unprovisioned: ['staging'],
    })
    expect(issues).toHaveLength(20)
    expect(issues).toContainEqual(
      expect.stringContaining('staging: [[kv_namespaces]] has no binding "PARITY_FIXTURE_CACHE"')
    )
  })
})

// ---- public sites -----------------------------------------------------------------------

describe('wrangler parity: public sites', () => {
  const app = 'parity'
  const sites = validatePluginManifest(
    {
      id: 'parity-sites',
      publicSites: { hostsVar: 'PARITY_HOSTS' },
      vars: [{ key: 'PARITY_HOSTS', example: 'www.example.test=www' }],
    },
    'apps/web/src/plugins/parity-sites/plugin.json'
  )
  const wide = {
    run_worker_first: ['/*', '!/assets/*', '!/site-assets/*'],
    not_found_handling: 'none',
  }
  const narrow = { run_worker_first: ['/api', '/api/*'] }
  const doc = (assets: Row, hosts: string, routes: string[] = []) => ({
    assets,
    vars: { PARITY_HOSTS: hosts },
    routes: routes.map(pattern => ({ pattern, custom_domain: true })),
  })

  it('the worker-first value the Worker expects is the one the plugin tooling writes', () => {
    expect([...PUBLIC_SITES_WORKER_FIRST]).toEqual([...WRITTEN_WORKER_FIRST])
  })

  it('no plugin with public sites: the list is the prefixes, as it always was', () => {
    expect(workerFirstPatterns(['/api', '/auth'], false)).toEqual([
      '/api',
      '/api/*',
      '/auth',
      '/auth/*',
    ])
    expect(pluginParityIssues(app, [], { production: narrow, staging: narrow })).toEqual([])
  })

  it('a plugin with public sites: every request but /assets/* reaches the Worker', () => {
    expect(workerFirstPatterns(['/api'], true)).toEqual(['/*', '!/assets/*', '!/site-assets/*'])
    expect(
      pluginParityIssues(app, [sites], {
        production: doc(wide, ''),
        staging: doc(wide, ''),
      })
    ).toEqual([])
  })

  it('a domain with public sites is held to the same, and its hosts are routed', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'domain-sites-'))
    try {
      const put = (file: string, text: string) => {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        writeFileSync(path.join(root, file), text)
      }
      put('apps/web/src/app.ts', "import { hr } from './hr'\nexport const APP_DOMAINS = [hr]\n")
      put(
        'apps/web/src/hr/index.ts',
        "export const hr = defineDomain({ id: 'hr', shared, publicSites: { hostsVar: 'PARITY_HOSTS', hosts, router } })\n"
      )
      const domains = domainSiteResources(root)
      expect(pluginTomlVars(domains)).toEqual([])
      expect(siteHostsFromToml(domains, 'PARITY_HOSTS = "hr.example.test"\n')).toEqual([
        'hr.example.test',
      ])
      expect(
        pluginParityIssues(app, domains, {
          production: doc(narrow, ''),
          staging: doc(wide, 'hr.example.test'),
        })
      ).toEqual([
        expect.stringMatching(/^production: \[assets\] run_worker_first .*\(domain hr declares/),
        expect.stringMatching(/^staging: "hr.example.test" .* has no route .*\(domain hr\)/),
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('a toml still on a prefix list fails, whether or not it is provisioned', () => {
    const issues = pluginParityIssues(app, [sites], {
      production: doc(narrow, ''),
      staging: doc(wide, ''),
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatch(/^production: \[assets\] run_worker_first must be/)
  })

  it('a site toml left on the SPA fallback fails, because a missing asset would get the shell', () => {
    const issues = pluginParityIssues(app, [sites], {
      production: doc({ ...wide, not_found_handling: 'single-page-application' }, ''),
      staging: doc(wide, ''),
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatch(/^production: \[assets\] not_found_handling must be "none"/)
  })

  it('no plugin with public sites: a toml still on none fails, and an absent key is the default', () => {
    const issues = pluginParityIssues(app, [], {
      production: { assets: { ...narrow, not_found_handling: 'none' } },
      staging: { assets: { ...narrow, not_found_handling: 'single-page-application' } },
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatch(/^production: \[assets\] not_found_handling is "none"/)
    expect(pluginParityIssues(app, [], { production: narrow, staging: narrow })).toEqual([])
  })

  it('a host in the hosts var with no route in that same toml fails the gate', () => {
    const hosts = 'www.example.test=www,docs.example.test=docs'
    const issues = pluginParityIssues(app, [sites], {
      production: doc(wide, hosts, ['www.example.test']),
      staging: doc(wide, 'www.staging.example.test', ['www.example.test']),
    })
    expect(issues).toEqual([
      expect.stringContaining('production: "docs.example.test" in PARITY_HOSTS has no route'),
      expect.stringContaining('staging: "www.staging.example.test" in PARITY_HOSTS has no route'),
    ])
  })

  it('a host routed in its own toml passes, custom domain or zone pattern', () => {
    const hosts = 'www.example.test=www,DOCS.example.test'
    expect(
      pluginParityIssues(app, [sites], {
        production: doc(wide, hosts, ['www.example.test', 'docs.example.test/*']),
        staging: doc(wide, '', []),
      })
    ).toEqual([])
  })

  it('an entry that is not a host is reported, not routed', () => {
    const issues = pluginParityIssues(app, [sites], {
      production: doc(wide, 'https://www.example.test', []),
      staging: doc(wide, '', []),
    })
    expect(issues).toEqual([
      expect.stringContaining('production: PARITY_HOSTS holds "https://www.example.test"'),
    ])
    expect(() => siteHostsFromToml([sites], 'PARITY_HOSTS = "*.example.test"\n')).toThrow(
      /invalid host/
    )
  })

  it('refuses a host claimed twice, in one var or across plugins, and the app’s own host', () => {
    const other = validatePluginManifest(
      {
        id: 'other-sites',
        publicSites: { hostsVar: 'OTHER_HOSTS' },
        vars: [{ key: 'OTHER_HOSTS' }],
      },
      'apps/web/src/plugins/other-sites/plugin.json'
    )
    const env = (hosts: string, others = '') => {
      const base = doc(wide, hosts, ['www.example.test', 'docs.example.test', 'app.example.test'])
      const vars = { ...base.vars, OTHER_HOSTS: others, APP_URL: 'https://app.example.test' }
      return { ...base, vars }
    }
    const issues = (hosts: string, others?: string) =>
      pluginParityIssues(app, [sites, other], { production: env(hosts, others), staging: env('') })
    const tenant = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b'
    expect(issues(`www.example.test=${tenant}:www`, 'docs.example.test=docs')).toEqual([])
    expect(issues('www.example.test=www,WWW.example.test=docs')).toEqual([
      'production: PARITY_HOSTS claims "www.example.test", already in PARITY_HOSTS (plugin parity-sites)',
    ])
    expect(issues('www.example.test=www', `www.example.test=${tenant}`)).toEqual([
      'production: OTHER_HOSTS claims "www.example.test", already in PARITY_HOSTS (plugin other-sites)',
    ])
    expect(issues('app.example.test=www')).toEqual([
      `production: PARITY_HOSTS claims "app.example.test", the app's own host (plugin parity-sites)`,
    ])
  })

  it('reads each environment from its own toml', () => {
    expect(
      siteHostsFromToml([sites], 'PARITY_HOSTS = "www.example.test=www, docs.example.test"\n')
    ).toEqual(['www.example.test', 'docs.example.test'])
    expect(siteHostsFromToml([sites], 'OTHER = "x"\n')).toEqual([])
  })

  it('a hosts var not yet in the tomls passes the gate and is demanded at deploy', () => {
    const bare = { production: { assets: wide }, staging: { assets: wide } }
    expect(pluginParityIssues(app, [sites], bare)).toEqual([])
    expect(pluginParityIssues(app, [sites], bare, { requireProvisioned: true })).toEqual([
      'production: [vars] is missing "PARITY_HOSTS" (plugin parity-sites)',
      'staging: [vars] is missing "PARITY_HOSTS" (plugin parity-sites)',
    ])
  })

  it('a hosts var is provisioned blank, so an example host never becomes a route', () => {
    expect(pluginTomlVars([sites])).toEqual([{ key: 'PARITY_HOSTS', value: '' }])
  })

  it('refuses a hosts var that is undeclared, secret or badly named', () => {
    expect(publicSitesProblems({ publicSites: { hostsVar: 'NOPE' }, vars: [] })).toEqual([
      expect.stringContaining('not declared in vars[]'),
    ])
    expect(
      publicSitesProblems({
        publicSites: { hostsVar: 'S' },
        vars: [{ key: 'S', secret: true }],
      })
    ).toEqual([expect.stringContaining('marked secret')])
    expect(publicSitesProblems({ publicSites: { hostsVar: 'lower' } })).toEqual([
      expect.stringContaining('must name a [vars] key'),
    ])
    expect(publicSitesProblems({})).toEqual([])
  })
})

// ---- the images binding ------------------------------------------------------------------

describe('wrangler parity: images binding', () => {
  const app = 'parity'
  const plugin = (id: string, binding: string) =>
    validatePluginManifest(
      { id, bindings: [{ type: 'images', binding }] },
      `apps/web/src/plugins/${id}/plugin.json`
    )
  const a = plugin('imgs-a', 'IMAGES')
  const text = patchToml('name = "x"\n', { bindings: pluginBindingBlocks(app, [a], 'production') })

  it('is written as the single [images] table, identically in both files', () => {
    const parsed = TOML.parse(text)
    expect(parsed.images).toEqual({ binding: 'IMAGES' })
    expect(pluginBindingBlocks(app, [a], 'staging')).toEqual(
      pluginBindingBlocks(app, [a], 'production')
    )
  })

  it('needs creating by nobody: cf-provision.sh is never handed one', () => {
    expect(pluginResourceList(app, [a], 'production')).toEqual([])
  })

  it('a missing table waits for deploy, then is reported per environment', () => {
    const empty = { production: {}, staging: {} }
    expect(pluginParityIssues(app, [a], empty)).toEqual([])
    expect(pluginParityIssues(app, [a], empty, { requireProvisioned: true })).toEqual([
      'production: [images] has no binding "IMAGES" (plugin imgs-a)',
      'staging: [images] has no binding "IMAGES" (plugin imgs-a)',
    ])
    const parsed = TOML.parse(text)
    expect(
      pluginParityIssues(
        app,
        [a],
        { production: parsed, staging: parsed },
        { requireProvisioned: true }
      )
    ).toEqual([])
  })

  it('takes no account-scoped name', () => {
    expect(() =>
      validatePluginManifest(
        { id: 'x', bindings: [{ type: 'images', binding: 'I', name: 'n' }] },
        'a'
      )
    ).toThrow(/has no account-scoped name/)
  })

  it('refuses two images bindings in one manifest', () => {
    expect(() =>
      validatePluginManifest(
        {
          id: 'x',
          bindings: [
            { type: 'images', binding: 'A' },
            { type: 'images', binding: 'B' },
          ],
        },
        'a'
      )
    ).toThrow(/more than one images binding/)
  })
})
