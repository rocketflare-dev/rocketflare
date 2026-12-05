/**
 * The app's config type, by module augmentation: the app's `src/config.ts` fills `config` with the
 * type its composition parses to, as `src/env.ts` fills `DatabaseRegistry` with its schema. Kit code
 * imports `AppConfig` from here, never the app's `config.ts`.
 *
 *     declare module '@rocketflare/kit-core/config/registry' {
 *       interface ConfigRegistry {
 *         config: AppConfigOf<typeof slices>
 *       }
 *     }
 *
 * Types only, but for `asAppConfig` (below). With nothing registered (a package compiled alone)
 * `AppConfig` is kit-core's keys.
 * A carrier (`c.get('config')`, a job's or task's context, `PluginContext.config`) holds the app's
 * whole config; a package function may take its own slice's type instead (`CoreConfig`, `AiConfig`,
 * `AgentsConfig`, `McpConfig`), which the whole config always satisfies.
 */
import type { CoreConfig } from '../config'

// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in the app
export interface ConfigRegistry {}

/** The app's whole config, or kit-core's keys in a program that registers none. */
export type AppConfig = ConfigRegistry extends { config: infer C extends object } ? C : CoreConfig

/**
 * The one widening of a config in kit code: a package's slice handed OUTWARD to code typed against
 * the app's whole config — a unit's `deploymentFeatures`, a plugin's `loginMethods` or `ssoPolicy`,
 * a public site's declaration — which an app or a plugin writes. Sound because the kit only ever
 * holds the app's own loaded config under a narrower TYPE. An identity function, so a package names
 * the one place it widens instead of casting at each site.
 */
export function asAppConfig(cfg: CoreConfig): AppConfig {
  return cfg as AppConfig
}
