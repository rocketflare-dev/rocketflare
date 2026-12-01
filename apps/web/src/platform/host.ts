/**
 * What the kit needs the app's host (`src/host.ts`) to provide: its unit list (`CoreHost`), and per
 * invocation the env → config, env → platform and env → database mappings (`EnvHost`). The kit
 * declares the shapes; only the app, which knows its runtime and its units, fills them, and passes
 * the host to each entry point.
 */
import type { RegisteredBindings } from '@rocketflare/shared/kit/registry'
import type { CoreUnit } from '../api/units'
import type { AppConfig } from '../config'
import type { DatabaseHandle } from '../db/client'
import type { DeferredWork } from './deferred'
import type { Platform } from './types'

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
 * cron and email dispatch derive their tables from, at call time — never at import.
 */
export interface CoreHost {
  readonly units: readonly CoreUnit[]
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
