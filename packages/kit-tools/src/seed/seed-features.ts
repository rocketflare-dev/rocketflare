/**
 * Per-organisation feature flags from `pnpm seed`, and the plugin seed hooks that may set them.
 *
 * Two ways in, one writer (`setTenantOverride`, the same function `/admin/feature-flags` uses):
 *
 * - `pnpm seed --feature <key>[=on|off][@<tenant-slug>]` (repeatable): an override on the seeded
 *   tenant, or on the tenant with that slug. `on` is the default.
 * - A plugin's `hooks.seed` / `hooks.seedDemo` calls `ctx.setFeature(key, enabled?, tenantId?)` —
 *   so reference data a plugin needs, and the flag that shows it, arrive with plain `pnpm seed`.
 *
 * An unknown key is refused by name, with the registry's keys: an override on a key nobody
 * declared would be a row the app never reads. The registry is the app's (`contracts`, handed in
 * by the seed entry as `kit.contracts`).
 */
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type { FeatureName } from '@rocketflare/kit-contracts/registry/features'
import type { Database, KitDatabase } from '@rocketflare/kit-core/db/client'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { tenants } from '@rocketflare/kit-core/schema'
import type { PluginSeedContext } from '@rocketflare/kit-sdk/plugin-types'
import { eq } from 'drizzle-orm'

export interface SeedFeatureRequest {
  key: string
  enabled: boolean
  /** `undefined` = the seeded tenant. */
  tenantSlug?: string
}

/** Every `--feature` on the command line (`--feature x` or `--feature=x`), parsed. */
export function parseSeedFeatureArgs(argv: readonly string[]): SeedFeatureRequest[] {
  const values: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--feature') {
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) {
        throw new Error('--feature needs a value: --feature <key>[=on|off][@<tenant-slug>]')
      }
      values.push(next)
      i++
    } else if (arg.startsWith('--feature=')) {
      values.push(arg.slice('--feature='.length))
    }
  }
  return values.map(parseOne)
}

function parseOne(value: string): SeedFeatureRequest {
  const match = /^([^=@\s]+)(?:=(on|off))?(?:@([a-z0-9-]+))?$/.exec(value)
  if (!match?.[1]) {
    throw new Error(`--feature ${value}: expected <key>[=on|off][@<tenant-slug>]`)
  }
  return {
    key: match[1],
    enabled: match[2] !== 'off',
    ...(match[3] ? { tenantSlug: match[3] } : {}),
  }
}

/** The key as a registered flag, or an error naming the keys that exist. */
export function featureKey(contracts: KitContractsSlice<'features'>, key: string): FeatureName {
  const { FEATURE_KEYS, isFeatureName } = contracts.features
  if (isFeatureName(key)) return key
  const known = FEATURE_KEYS.length > 0 ? FEATURE_KEYS.join(', ') : 'none registered'
  throw new Error(`unknown feature flag "${key}" (known: ${known})`)
}

/** `ctx.setFeature`: an override on `tenantId` (default: the seeded tenant), set by `setByUserId`. */
export function seedFeatureSetter(
  db: KitDatabase,
  contracts: KitContractsSlice<'features'>,
  defaultTenantId: string,
  setByUserId: string
): PluginSeedContext['setFeature'] {
  return async (key, enabled = true, tenantId = defaultTenantId) => {
    await setTenantOverride(
      db,
      contracts,
      featureKey(contracts, key),
      tenantId,
      enabled,
      setByUserId
    )
  }
}

/** Apply the command line's `--feature` requests; answers one log line per override. */
export async function applySeedFeatures(
  db: KitDatabase,
  contracts: KitContractsSlice<'features'>,
  requests: readonly SeedFeatureRequest[],
  seeded: { id: string; slug: string },
  setByUserId: string
): Promise<string[]> {
  const lines: string[] = []
  for (const request of requests) {
    const key = featureKey(contracts, request.key)
    let tenant = seeded
    if (request.tenantSlug && request.tenantSlug !== seeded.slug) {
      const found = await db.query.tenants.findFirst({
        where: eq(tenants.slug, request.tenantSlug),
      })
      if (!found)
        throw new Error(`--feature ${key}@${request.tenantSlug}: no tenant with that slug`)
      tenant = { id: found.id, slug: found.slug }
    }
    await setTenantOverride(db, contracts, key, tenant.id, request.enabled, setByUserId)
    lines.push(`  feature ${key.padEnd(24)} ${request.enabled ? 'on' : 'off'} for ${tenant.slug}`)
  }
  return lines
}

/** A unit as the seed reads it: its id, and the two seed hooks a plugin or a domain may declare. */
export interface SeedUnit {
  readonly shared: { readonly id: string }
  /** A plugin's `requires.plugins` (`'<id>'` or `'<id> <range>'`): their hooks run first. */
  readonly requires?: { readonly plugins?: readonly string[] }
  /** A domain's `dependsOn`: those units' hooks run first. */
  readonly dependsOn?: readonly string[]
  readonly hooks?: {
    readonly seed?: (db: Database, ctx: PluginSeedContext) => Promise<void>
    readonly seedDemo?: (db: Database, ctx: PluginSeedContext) => Promise<void>
  }
}

/**
 * `units` in dependency order: each after the installed units it requires (`requires.plugins`)
 * or depends on (`dependsOn`), so its seed can link to their rows. Stable: among units whose
 * prerequisites have run, the earliest in `units` (barrel order) goes next. A prerequisite that is
 * not installed is ignored; a cycle runs once nothing else can, in barrel order.
 */
export function seedOrder<U extends SeedUnit>(units: readonly U[]): U[] {
  const installed = new Set(units.map(u => u.shared.id))
  const prerequisites = (u: U) =>
    [
      ...(u.requires?.plugins ?? []).map(r => r.trim().split(/\s+/)[0] ?? ''),
      ...(u.dependsOn ?? []),
    ].filter(id => id !== u.shared.id && installed.has(id))
  const done = new Set<string>()
  const out: U[] = []
  const left = [...units]
  while (left.length > 0) {
    const ready = left.findIndex(u => prerequisites(u).every(id => done.has(id)))
    // A cycle: nothing is ready, so the earliest left goes, and the order goes on from there.
    const [next] = left.splice(ready === -1 ? 0 : ready, 1)
    if (!next) break
    done.add(next.shared.id)
    out.push(next)
  }
  return out
}

/**
 * Run one seed hook across the installed units in dependency order (`seedOrder`), so a unit's
 * hook runs after those of the units it requires. One unit's failure is reported and the rest
 * still run — a half-seeded workspace beats none.
 */
export async function runPluginSeedHooks(
  plugins: readonly SeedUnit[],
  hook: 'seed' | 'seedDemo',
  db: Database,
  context: (plugin: SeedUnit) => PluginSeedContext,
  log: (line: string) => void
): Promise<void> {
  for (const plugin of seedOrder(plugins)) {
    const run = plugin.hooks?.[hook]
    if (!run) continue
    try {
      await run(db, context(plugin))
    } catch (error) {
      log(`  ${plugin.shared.id.padEnd(7)} FAILED: ${(error as Error).message}`)
    }
  }
}
