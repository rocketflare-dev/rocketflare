/**
 * One Worker invocation outside a request — a cron tick, an inbound message — as kit-core's
 * `Invocation`: config and platform built once from the app's host, the host's database opener,
 * and the execution context's `waitUntil` behind a tracker
 * (`@rocketflare/kit-core/platform/internal/deferred`), so the handle the dispatch opens closes
 * only after every promise the invocation deferred has settled.
 */
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { EnvHost, Invocation } from '@rocketflare/kit-core/platform/host'
import { trackDeferred } from '@rocketflare/kit-core/platform/internal/deferred'
import type { WaitUntil } from '@rocketflare/kit-core/platform/types'

export function invocationOf<E extends RegisteredBindings>(
  host: EnvHost<E>,
  env: E,
  ctx: WaitUntil
): Invocation<E> {
  const config = host.config(env)
  const deferred = trackDeferred(ctx)
  return {
    env,
    config,
    platform: host.platform(env, config),
    openDatabase: () => host.database(env, config),
    waitUntil: promise => deferred.waitUntil(promise),
    closeWhenSettled: close => deferred.closeWhenSettled(close),
  }
}
