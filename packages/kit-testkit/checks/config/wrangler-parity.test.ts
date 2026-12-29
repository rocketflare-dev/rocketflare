/**
 * wrangler.toml ⇄ wrangler.staging.toml parity.
 *
 * The app deploys two standalone Worker configs: `[env.*]` does not inherit bindings, so the
 * two files are copies that must differ ONLY in name, routes, `[vars]` values and resource ids.
 * Everything application code can observe — binding names, DO class names, compatibility date
 * and flags, `[limits]`, crons, `[assets]` — must be identical, or a Worker behaves differently
 * in staging and production. Account-scoped resource names (Workflow `name`, queue `queue`, R2
 * `bucket_name`) must additionally DIFFER, because the last deployer of a shared Workflow name
 * owns it and runs the other environment's instances under its own bindings.
 *
 * Placeholder check: `<HYPERDRIVE_ID>`-style tokens are allowed while the app is unprovisioned, so
 * PR CI (`ci.yml`) stays green on a fresh copy. The deploy workflow sets `REQUIRE_PROVISIONED=1`
 * before its test step and the placeholder `describe` runs only then. See docs/DEPLOY.md.
 *
 * A kit check (the always tier). Parity is harm: a Worker that behaves differently in staging, or
 * a resource one environment takes from the other, fails in every app. The kit's naming
 * conventions (the dead-letter queue `<jobs>-dlq` / `-dlq-staging`, the staging Worker
 * `<name>-staging`, the `-staging` suffix) are opinions: in an app a different name is a
 * `⚠ [kit-check] wrangler-parity` line, so long as it still differs from production. A top-level
 * key or a `vars.<NAME>` the app means to differ is named in `apps/web/src/kit-checks.ts` under
 * `wranglerParity`, with the reason; an entry that excuses no difference fails. An environment
 * the app never provisions (`staging`, for an app that deploys production alone) is named under
 * `unprovisionedEnvironments`, with the reason: its toml keeps the same shape, and only its
 * placeholder ids stay allowed under `REQUIRE_PROVISIONED=1`; an entry whose toml holds no
 * placeholder, or that names no environment, fails.
 */

import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { apiPrefixes, workerFirstPatternsOf } from '@rocketflare/kit-core/http/api-prefixes'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testHost } from '../../src/fixtures/entry-points'
import {
  exemptionHint,
  kitCheckInput,
  kitChoice,
  unusedEntries,
} from '../../src/fixtures/kit-checks'
import { installedPlugins, installedPluginTomlIssues } from '../../src/fixtures/plugins'
import { WEB_ROOT } from '../../src/fixtures/source-files'

type Toml = Record<string, unknown>
type Row = Record<string, unknown>

// apps/web — resolved from the test kit's location, NOT process.cwd(), so the test reads the same
// tomls whether vitest is started from the workspace root (`pnpm test`) or from apps/web.
const WEB_DIR = WEB_ROOT
const read = (file: string): Toml =>
  TOML.parse(fs.readFileSync(path.join(WEB_DIR, file), 'utf8')) as Toml

const prod = read('wrangler.toml')
const staging = read('wrangler.staging.toml')

// What this checkout actually has installed, as the manifest and its git-ignored sidecar record
// it, so a `--local` install is held to the same parity rules.
const REPO_ROOT = path.resolve(WEB_DIR, '../..')
const installed = installedPlugins(REPO_ROOT)

/** A plugin or a domain of the app serves public sites. */
const SERVES_SITES = () => testHost.units.some(u => u.publicSites)

/** The app's prefixes and `run_worker_first` patterns, built from its units as the app builds them. */
// Read when a test runs: the app the test kit drives is loaded before the first hook, not at import.
const API_PREFIXES = () => apiPrefixes(testHost.units)
const WORKER_FIRST_PATTERNS = () => workerFirstPatternsOf(testHost.units)

/** The run_worker_first patterns an installed plugin contributes, rather than the kit itself. */
const PLUGIN_WORKER_FIRST = new Set(
  installed.flatMap(p => p.apiPrefixes.flatMap(prefix => [prefix, `${prefix}/*`]))
)

// ---- the app's exemptions (kit-checks.ts `wranglerParity`) ------------------------------

let exempt: Readonly<Record<string, string>> = {}
const excused = new Set<string>()
beforeAll(async () => {
  exempt = await kitCheckInput('wranglerParity')
})
/** Whether the app means `key` to differ; records the entry as used. */
const mayDiffer = (key: string) => {
  if (!Object.hasOwn(exempt, key)) return false
  excused.add(key)
  return true
}
afterAll(() => {
  // After every test: an entry that excused no difference fails the file.
  const unused = unusedEntries(exempt, excused)
  if (unused.length > 0)
    throw new Error(
      `kit-checks.ts wranglerParity: ${unused.join(', ')} excuse no difference between the tomls — drop them`
    )
})

// ---- the environments the app never provisions (kit-checks.ts `unprovisionedEnvironments`) --

const TOMLS = { production: prod, staging } as const
type EnvName = keyof typeof TOMLS
let unprovisioned: Readonly<Record<string, string>> = {}
beforeAll(async () => {
  unprovisioned = await kitCheckInput('unprovisionedEnvironments')
})
/** The environments the app names that are still unprovisioned: their placeholders stay allowed. */
const unprovisionedEnvs = (): EnvName[] =>
  (Object.keys(TOMLS) as EnvName[]).filter(
    env => Object.hasOwn(unprovisioned, env) && strings(TOMLS[env]).some(s => PLACEHOLDER.test(s))
  )
afterAll(() => {
  // An entry naming no environment, or one whose toml holds no placeholder any more, excuses nothing.
  const unused = unusedEntries(unprovisioned, new Set(unprovisionedEnvs()))
  if (unused.length > 0)
    throw new Error(
      `kit-checks.ts unprovisionedEnvironments: ${unused.join(', ')} name no environment whose toml still holds a <PLACEHOLDER> — drop them`
    )
})

// ---- helpers ----------------------------------------------------------------------------

const get = (obj: unknown, dotted: string): unknown =>
  dotted.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object') return (acc as Row)[key]
    return undefined
  }, obj)

const rows = (obj: Toml, dotted: string): Row[] => {
  const v = get(obj, dotted)
  return Array.isArray(v) ? (v as Row[]) : []
}

/** Sorted projection of an array-of-tables section, keeping only environment-invariant keys. */
const shape = (obj: Toml, section: string, keys: string[]): Row[] =>
  rows(obj, section)
    .map(r => Object.fromEntries(keys.map(k => [k, r[k]])))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))

const names = (obj: Toml, section: string, key: string): string[] =>
  rows(obj, section)
    .map(r => String(r[key]))
    .sort()

/** Every string value in the parsed document (comments are gone after parsing). */
const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) for (const x of v) strings(x, out)
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out)
  return out
}

const PLACEHOLDER = /^<[A-Z0-9_]+>$/

// Sections whose *binding names + class names* must match. `keys` are the environment-invariant
// fields (what code sees); `scopedKey` is the account-scoped resource name that must differ.
const BINDING_SECTIONS: Array<{ section: string; keys: string[]; scopedKey?: string }> = [
  { section: 'kv_namespaces', keys: ['binding'] },
  { section: 'hyperdrive', keys: ['binding'] },
  { section: 'ratelimits', keys: ['name', 'simple'] },
  { section: 'queues.producers', keys: ['binding'], scopedKey: 'queue' },
  {
    section: 'queues.consumers',
    keys: ['max_batch_size', 'max_batch_timeout', 'max_retries', 'retry_delay'],
    scopedKey: 'queue',
  },
  { section: 'durable_objects.bindings', keys: ['name', 'class_name'] },
  { section: 'workflows', keys: ['binding', 'class_name'], scopedKey: 'name' },
  // `jurisdiction` follows DATA_JURISDICTION, which both files share.
  { section: 'r2_buckets', keys: ['binding', 'jurisdiction'], scopedKey: 'bucket_name' },
  { section: 'analytics_engine_datasets', keys: ['binding'], scopedKey: 'dataset' },
  // `service` names a Worker, and a Worker name is account-scoped: SELF is each file's own name.
  { section: 'services', keys: ['binding'], scopedKey: 'service' },
]

// ---- must match -------------------------------------------------------------------------

describe('wrangler parity: must match', () => {
  it.each([
    'main',
    'compatibility_date',
    'compatibility_flags',
    'limits',
    'placement',
    'observability',
    'assets',
  ])('top-level `%s` is identical', key => {
    if (JSON.stringify(staging[key]) !== JSON.stringify(prod[key]) && mayDiffer(key)) return
    expect(staging[key], exemptionHint('wranglerParity', key)).toEqual(prod[key])
  })

  it('[triggers].crons are identical', () => {
    expect(get(staging, 'triggers.crons')).toEqual(get(prod, 'triggers.crons'))
  })

  it('[vars] declare the same KEYS (values may differ)', () => {
    const keys = (o: Toml) => Object.keys((o.vars as Row) ?? {}).sort()
    const p = keys(prod)
    const s = keys(staging)
    const odd = [...p.filter(k => !s.includes(k)), ...s.filter(k => !p.includes(k))]
    const unexcused = odd.filter(k => !mayDiffer(`vars.${k}`))
    expect(
      unexcused.map(k => `vars.${k} is declared in one toml only`),
      exemptionHint('wranglerParity', `vars.${unexcused[0] ?? '<NAME>'}`)
    ).toEqual([])
  })

  it('[vars].DATA_JURISDICTION is identical, and every R2 binding names it', () => {
    // One jurisdiction for the app's storage: a bucket, a namespace and the hub ids follow it.
    const jurisdiction = get(prod, 'vars.DATA_JURISDICTION') ?? ''
    expect(get(staging, 'vars.DATA_JURISDICTION') ?? '').toBe(jurisdiction)
    expect(['', 'eu', 'us', 'fedramp']).toContain(jurisdiction)
    for (const toml of [prod, staging]) {
      for (const bucket of rows(toml, 'r2_buckets'))
        expect(bucket.jurisdiction ?? '', String(bucket.binding)).toBe(jurisdiction)
    }
  })

  it('[vars].APP_ENV is production / staging respectively', () => {
    expect(get(prod, 'vars.APP_ENV')).toBe('production')
    expect(get(staging, 'vars.APP_ENV')).toBe('staging')
  })

  it.each(BINDING_SECTIONS)('$section: same binding names and classes', ({ section, keys }) => {
    expect(shape(staging, section, keys)).toEqual(shape(prod, section, keys))
  })

  it('a rate limiter’s name says what it holds: the limit is found by it', () => {
    for (const limiter of rows(prod, 'ratelimits')) {
      const { limit, period } = (limiter.simple ?? {}) as Row
      const named = /^RATE_LIMIT_(\d+)_PER_(MINUTE|10_SECONDS)$/.exec(String(limiter.name))
      // Another name is a limiter the app's own code calls.
      if (named) {
        expect([Number(named[1]), named[2] === 'MINUTE' ? 60 : 10], String(limiter.name)).toEqual([
          limit,
          period,
        ])
      }
    }
  })

  it('no two rate limiters share a namespace_id: they would share their counts', () => {
    for (const toml of [prod, staging]) {
      const ids = names(toml, 'ratelimits', 'namespace_id')
      expect(ids).toEqual([...new Set(ids)])
    }
  })

  it('[ai] binding (when present) is identical', () => {
    expect(get(staging, 'ai.binding')).toEqual(get(prod, 'ai.binding'))
  })

  it('[images] binding (when present) is identical', () => {
    expect(get(staging, 'images.binding')).toEqual(get(prod, 'images.binding'))
  })

  it('[[migrations]] (Durable Object class migrations) are identical', () => {
    expect(staging.migrations).toEqual(prod.migrations)
  })

  it('every Durable Object class_name is identical and in-script (no script_name)', () => {
    const cls = (o: Toml) => names(o, 'durable_objects.bindings', 'class_name')
    expect(cls(staging)).toEqual(cls(prod))
    for (const r of [
      ...rows(prod, 'durable_objects.bindings'),
      ...rows(staging, 'durable_objects.bindings'),
    ]) {
      expect(
        r.script_name,
        'DO hub lives in this worker; a cross-script binding is a different design'
      ).toBeUndefined()
    }
  })

  it('[assets] routes every Worker-owned prefix to the Worker FIRST', () => {
    // The asset router runs BEFORE the Worker, and `single-page-application` answers anything it
    // considers a NAVIGATION with index.html without invoking `fetch`. An `<object>` embed and an
    // `<a download>` click are navigations, so a prefix missing here is silently served the app
    // shell for exactly those requests — while every API test still passes, because they drive the
    // Hono app directly and never reach the asset router. This assertion is the only thing that
    // catches it, so it is an equality against the one list `isApiPath` uses, not a subset check.
    for (const [label, config] of [
      ['production', prod],
      ['staging', staging],
    ] as const) {
      // The other state is written, and restored, with `run_worker_first`.
      expect(get(config, 'assets.not_found_handling'), label).toBe(
        SERVES_SITES() ? 'none' : 'single-page-application'
      )
      // Equality, not a subset — but over the prefixes the KIT owns. WORKER_FIRST_PATTERNS is
      // built from the server barrel, so an installed plugin inflates it while the toml stays bare
      // until `provision cloudflare` writes them. Subtracting the plugin's
      // patterns from both sides keeps this exact where it protects something, and silent where
      // provisioning rather than the kit fills the gap; `pluginParityIssues` under
      // REQUIRE_PROVISIONED=1 is what demands the plugin half.
      const workerFirst = (get(config, 'assets.run_worker_first') ?? []) as string[]
      expect(
        workerFirst.filter(pattern => !PLUGIN_WORKER_FIRST.has(pattern)),
        label
      ).toEqual(WORKER_FIRST_PATTERNS().filter(pattern => !PLUGIN_WORKER_FIRST.has(pattern)))
    }
  })

  it('the jobs consumer dead-letters into its own, unconsumed, per-environment queue', () => {
    const dlqOf = (config: Toml) => {
      const jobs = rows(config, 'queues.producers').find(r => r.binding === 'JOBS_QUEUE')?.queue
      const consumer = rows(config, 'queues.consumers').find(r => r.queue === jobs)
      return { jobs: String(jobs), dlq: consumer?.dead_letter_queue as string | undefined }
    }
    const p = dlqOf(prod)
    const s = dlqOf(staging)
    // Without one, a message that failed every retry is simply deleted — nothing records it.
    expect(p.dlq, 'the production jobs consumer has a dead_letter_queue').toBeTruthy()
    expect(s.dlq, 'the staging jobs consumer has a dead_letter_queue').toBeTruthy()
    // Account-scoped like the queue itself: never the other environment's.
    expect(s.dlq).not.toBe(p.dlq)
    // The kit's names for them: a convention.
    expect(
      kitChoice('wrangler-parity', [
        ...(p.dlq === `${p.jobs}-dlq` ? [] : [`production DLQ ${p.dlq} is not ${p.jobs}-dlq`]),
        ...(s.dlq === `${p.jobs}-dlq-staging`
          ? []
          : [`staging DLQ ${s.dlq} is not ${p.jobs}-dlq-staging`]),
      ])
    ).toEqual([])
    for (const [config, dlq] of [
      [prod, p.dlq],
      [staging, s.dlq],
    ] as const) {
      // It shares the jobs prefix `queue.ts` dispatches on: a consumer would REPROCESS it.
      expect(names(config, 'queues.consumers', 'queue')).not.toContain(dlq)
    }
  })

  it('both files declare the baseline bindings', () => {
    expect(names(prod, 'kv_namespaces', 'binding')).toContain('RATE_LIMIT_KV')
    expect(get(prod, 'assets.binding')).toBe('ASSETS')
    expect(prod.compatibility_flags).toContain('nodejs_compat')
  })
})

// ---- the database driver ----------------------------------------------------------------

describe('wrangler parity: database driver', () => {
  const driverOf = (config: Record<string, unknown>) =>
    (get(config, 'vars.DATABASE_DRIVER') as string | undefined) ?? 'postgres'
  const hasHyperdrive = (config: Record<string, unknown>) =>
    names(config, 'hyperdrive', 'binding').includes('HYPERDRIVE')

  it('DATABASE_DRIVER is neon or postgres in each file (they may differ: staging switches first)', () => {
    for (const config of [prod, staging]) expect(['neon', 'postgres']).toContain(driverOf(config))
  })

  it('HYPERDRIVE is declared by both files or neither', () => {
    expect(hasHyperdrive(staging)).toBe(hasHyperdrive(prod))
  })

  it('a neon file carries no [[hyperdrive]] block — wrangler refuses a Hyperdrive id that does not exist', () => {
    for (const config of [prod, staging]) {
      if (driverOf(config) === 'neon') expect(hasHyperdrive(config)).toBe(false)
    }
  })
})

// ---- the email sender -------------------------------------------------------------------

describe('wrangler parity: email sender', () => {
  const senderOf = (config: Record<string, unknown>) =>
    (get(config, 'vars.EMAIL_SENDER') as string | undefined) ?? 'resend'

  it('EMAIL_SENDER is resend or cloudflare in each file (they may differ: staging switches first)', () => {
    for (const config of [prod, staging])
      expect(['resend', 'cloudflare']).toContain(senderOf(config))
  })

  it('[[send_email]] is identical in both files, or in neither', () => {
    expect(staging.send_email).toEqual(prod.send_email)
  })

  it('a cloudflare file declares the EMAIL send_email binding it sends through', () => {
    for (const config of [prod, staging]) {
      if (senderOf(config) === 'cloudflare')
        expect(names(config, 'send_email', 'name')).toContain('EMAIL')
    }
  })
})

// ---- must differ ------------------------------------------------------------------------

describe('wrangler parity: must differ', () => {
  it('staging name differs from production (by convention: production name + "-staging")', () => {
    expect(staging.name).not.toBe(prod.name)
    expect(
      kitChoice(
        'wrangler-parity',
        staging.name === `${prod.name}-staging`
          ? []
          : [`staging name ${String(staging.name)} is not ${String(prod.name)}-staging`]
      )
    ).toEqual([])
  })

  it('every account-scoped resource name in staging differs from production (by convention, -staging)', () => {
    for (const { section, scopedKey } of BINDING_SECTIONS) {
      if (!scopedKey) continue
      const p = names(prod, section, scopedKey)
      const s = names(staging, section, scopedKey)
      expect(s.length, `${section}: same number of entries`).toBe(p.length)
      for (const name of s) {
        expect(p, `${section}.${scopedKey} "${name}" is shared with production`).not.toContain(name)
      }
      expect(
        kitChoice(
          'wrangler-parity',
          s
            .filter(name => !/[-_]staging$/.test(name))
            .map(name => `${section}.${scopedKey} "${name}" does not end with -staging`)
        )
      ).toEqual([])
    }
  })

  it('resource ids differ between environments once provisioned', () => {
    // Skipped while placeholders remain (both files carry the same token shape but different text).
    for (const section of ['hyperdrive', 'kv_namespaces']) {
      const p = names(prod, section, 'id')
      const s = names(staging, section, 'id')
      for (const id of s) {
        if (PLACEHOLDER.test(id)) continue
        expect(p, `${section}.id "${id}" is shared with production`).not.toContain(id)
      }
    }
  })

  it('[vars].APP_URL differs', () => {
    expect(get(staging, 'vars.APP_URL')).not.toEqual(get(prod, 'vars.APP_URL'))
  })
})

// ---- provisioned ------------------------------------------------------------------------

describe.runIf(process.env.REQUIRE_PROVISIONED === '1')(
  'wrangler parity: provisioned (REQUIRE_PROVISIONED=1)',
  () => {
    it.each([
      ['wrangler.toml', 'production'],
      ['wrangler.staging.toml', 'staging'],
    ] as const)('%s contains no <PLACEHOLDER> values', (_file, env) => {
      // An environment the app never provisions keeps its placeholders (kit-checks.ts).
      if (unprovisionedEnvs().includes(env)) return
      const left = strings(TOMLS[env]).filter(s => PLACEHOLDER.test(s))
      expect(
        left,
        'run `pnpm provision <env>` (packages/kit-tools/bin/cf-provision.sh) and paste the ids'
      ).toEqual([])
    })

    it('hyperdrive and KV ids differ between environments', () => {
      for (const section of ['hyperdrive', 'kv_namespaces']) {
        const p = new Set(names(prod, section, 'id'))
        for (const id of names(staging, section, 'id'))
          expect(p.has(id), `${section}.id shared`).toBe(false)
      }
    })
  }
)

// ---- installed plugins ------------------------------------------------------------------

/**
 * What this checkout has installed, against its own tomls. How the rule reads a plugin's
 * declarations, over fixture plugins, is kit-tools' test
 * (`packages/kit-tools/tests/config/plugin-resources-parity.test.ts`).
 */
describe('wrangler parity: installed plugins', () => {
  it('every installed plugin is declared in both tomls', () => {
    expect(
      installedPluginTomlIssues(REPO_ROOT, {
        requireProvisioned: process.env.REQUIRE_PROVISIONED === '1',
        unprovisioned: unprovisionedEnvs(),
      })
    ).toEqual([])
  })

  it('every installed plugin prefix reaches the Worker first', () => {
    // `run_worker_first` is asserted equal to WORKER_FIRST_PATTERNS above, and that list is built
    // from the app's units — so this checks the other half: that the MANIFEST and the barrel
    // agree about which prefixes the plugin owns.
    for (const plugin of installed)
      for (const prefix of plugin.apiPrefixes)
        expect(API_PREFIXES(), `${plugin.id} declares ${prefix}`).toContain(prefix)
  })

  it('this checkout: the tomls hold the value its installed plugins call for', () => {
    const expected = SERVES_SITES()
      ? ['/*', '!/assets/*', '!/site-assets/*']
      : WORKER_FIRST_PATTERNS().filter(pattern => !PLUGIN_WORKER_FIRST.has(pattern))
    for (const config of [prod, staging]) {
      const workerFirst = (get(config, 'assets.run_worker_first') ?? []) as string[]
      expect(workerFirst.filter(pattern => !PLUGIN_WORKER_FIRST.has(pattern))).toEqual(expected)
    }
  })
})
