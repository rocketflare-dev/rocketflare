/**
 * The app's config type, by module augmentation: the app's `src/config.ts` fills `config` with the
 * type its composition parses to, as `src/env.ts` fills `DatabaseRegistry` with its schema. Kit code
 * imports `AppConfig` from here, never the app's `config.ts`.
 *
 *     declare module './kit-config/registry' {
 *       interface ConfigRegistry {
 *         config: AppConfigOf<typeof slices>
 *       }
 *     }
 *
 * Types only. With nothing registered (a package compiled alone) `AppConfig` is kit-core's keys.
 * A carrier (`c.get('config')`, a job's or task's context, `PluginContext.config`) holds the app's
 * whole config; a package function may take its own slice's type instead (`CoreConfig`, `AiConfig`,
 * `AgentsConfig`, `McpConfig`), which the whole config always satisfies.
 */
import type { CoreConfig } from './core'

// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in the app
export interface ConfigRegistry {}

/** The app's whole config, or kit-core's keys in a program that registers none. */
export type AppConfig = ConfigRegistry extends { config: infer C extends object } ? C : CoreConfig
