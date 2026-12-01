/**
 * What the kit needs the app's host (`src/host.ts`) to provide per invocation: the env → config
 * and env → platform mappings. The kit declares the shape; only the app, which knows its runtime,
 * fills it, and passes it to each entry point.
 */
import type { RegisteredBindings } from '@rocketflare/shared/kit/registry'
import type { AppConfig } from '../config'
import type { Platform } from './types'

/** Builds an invocation's `Platform` from its bindings and validated config. */
export type PlatformFactory<E = RegisteredBindings> = (env: E, config: AppConfig) => Platform

export interface EnvHost<E = RegisteredBindings> {
  config(env: E): AppConfig
  platform: PlatformFactory<E>
}
