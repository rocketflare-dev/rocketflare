/**
 * What the kit needs the app's host (`src/kit.ts`) to provide: its units and contracts
 * (`CoreHost`), and per invocation the env → config, env → platform and env → database mappings
 * (`EnvHost`). The kit declares the shapes; only the app, which knows its runtime and its units,
 * fills them, and passes the host to each entry point.
 */
import type { KitContracts, KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { AppConfig } from '../config/registry'
import type { DatabaseHandle } from '../db/client'
import type { CoreUnit } from '../units/units'
import type { DeferredWork } from './internal/deferred'
import type { Platform } from './types'

/**
 * Validates a config from an env object: the app's `loadConfig` (`kit.config`), memoised per env
 * object, throwing `ConfigError` on an invalid one. It takes any value, as the schema does. Kit
 * code that needs config where nothing carries it yet (the config and request-logger middleware,
 * the tool gate's stub context) takes the loader, never the app's `config.ts`.
 */
export type ConfigLoader = (env: unknown) => AppConfig

/** Builds an invocation's `Platform` from its bindings and validated config. */
export type PlatformFactory<E = RegisteredBindings> = (env: E, config: AppConfig) => Platform

/**
 * Opens a database handle for one invocation from its bindings and validated config. The caller
 * owns the handle and closes it — through the invocation's `closeWhenSettled`, never directly, when
 * the invocation defers work.
 */
export type DatabaseFactory<E = RegisteredBindings> = (env: E, config: AppConfig) => DatabaseHandle

/**
 * The app's static choices kit-core reads. `units` is every unit, the kit's own first: what job,
 * cron and email dispatch derive their tables from, at call time — never at import. `contracts`
 * is the app's contracts object (`@rocketflare/shared/contracts`): the closed job, agent, feature
 * and realtime sets those units open, which the job consumer parses with and every invocation's
 * context carries.
 */
export interface CoreHost {
  readonly units: readonly CoreUnit[]
  readonly contracts: KitContracts
}

/**
 * What a kit function that reads the app's units AND its contracts takes: one `host`, never the
 * two lists as separate parameters, so they cannot come from two compositions. `K` names the
 * contract parts it reads (`HostSlice<'features'>`); the contracts' `units` are always included,
 * which is what refuses contracts built from a subset of the app's units.
 *
 * It holds the two app-lifetime lists and nothing per invocation: the database, the config, the
 * platform and who is acting travel beside it. Every context and deps object that carries
 * `units` and `contracts` (`kit`, `JobContext`, `PluginContext`, `MagicLinkDeps`…) is one
 * already; a route passes `hostOf(c)`.
 */
export interface HostSlice<K extends Exclude<keyof KitContracts, 'units'> = never> {
  readonly units: readonly CoreUnit[]
  readonly contracts: KitContractsSlice<K>
}

export interface EnvHost<E = RegisteredBindings> {
  config(env: E): AppConfig
  platform: PlatformFactory<E>
  database: DatabaseFactory<E>
}

/**
 * One invocation outside a request — a cron tick, an inbound message — as the entry point hands it
 * to kit-core: its config and platform, built once; a database opener; and its deferred work
 * (`waitUntil`, recorded so the handle closes after it, `deferred.ts`).
 */
export interface Invocation<E = RegisteredBindings> extends DeferredWork {
  readonly env: E
  readonly config: AppConfig
  readonly platform: Platform
  /** A handle for this invocation, opened when called. Close it with `closeWhenSettled`. */
  openDatabase(): DatabaseHandle
}
