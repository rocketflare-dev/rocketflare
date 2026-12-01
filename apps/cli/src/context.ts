/**
 * Per-invocation command context: resolved config, logger (stderr), output (stdout), the app's
 * contracts and the injectable `fetch`/`open` seams tests use. Commands receive a context and
 * return; they never touch `process` directly.
 *
 * The contracts are the APP's (its closed agent, feature, job and realtime sets, built from every
 * unit it holds): the entry (`cli.ts`) hands them in, and a command parses a response that embeds
 * a closed set with the schema it reads from `ctx.contracts`, never by importing the app's object.
 */
import type { KitContracts } from '@rocketflare/shared/kit/contracts'
import { type ApiClient, createApiClient, type FetchLike } from './api'
import { type ConfigStore, createConfigStore, ENV, type Env, type ResolvedConfig } from './config'
import { NotLoggedInError } from './errors'
import { BIN_NAME } from './package-info'
import { createLogger, type Logger } from './utils/logger'
import { createOutput, type Output } from './utils/output'

export type OpenLike = (url: string) => Promise<unknown>

export interface CommandContext {
  store: ConfigStore
  /** Config merged with env and `--server` — what the command should use. */
  config: ResolvedConfig
  json: boolean
  log: Logger
  out: Output
  fetch: FetchLike
  open: OpenLike
  binName: string
  /**
   * The app's contracts, as the entry built them. A command takes the slice it parses with
   * (`KitContractsSlice<'agents'>`, say), so a schema embedding an agent or feature key accepts
   * every key the app's plugins and domains declare.
   */
  contracts: KitContracts
}

export interface ContextOptions {
  /** `--server <url>` */
  server?: string
  json?: boolean
  store?: ConfigStore
  env?: Env
  log?: Logger
  out?: Output
  fetch?: FetchLike
  open?: OpenLike
  /** The app's contracts (`@rocketflare/shared/contracts`): the entry passes them. */
  contracts: KitContracts
}

export async function createContext(options: ContextOptions): Promise<CommandContext> {
  const env = options.env ?? process.env
  const store = options.store ?? createConfigStore({ env })
  const json = options.json ?? false
  const config = await store.resolve({ serverUrl: options.server })
  const log = options.log ?? createLogger({ debug: Boolean(env[ENV.debug]) })
  if (config.envOverridesLogin) {
    const names = [
      config.apiKeySource === 'env' ? ENV.apiKey : null,
      config.serverUrlSource === 'env' ? ENV.url : null,
    ].filter(Boolean)
    log.warn(
      `${names.join(' and ')} from the environment override${names.length === 1 ? 's' : ''} your saved login` +
        `${config.envOverridesLogin.savedServerUrl ? ` (${config.envOverridesLogin.savedServerUrl})` : ''}` +
        ` — this command talks to ${config.serverUrl}. Unset ${names.length === 1 ? 'it' : 'them'} to use the login.`
    )
  }
  return {
    store,
    config,
    json,
    log,
    out: options.out ?? createOutput({ json }),
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    open: options.open ?? (async url => (await import('open')).default(url)),
    binName: BIN_NAME,
    contracts: options.contracts,
  }
}

/** An authenticated client, or `NotLoggedInError` (exit 2) when no key is configured. */
export function requireClient(ctx: CommandContext): ApiClient {
  if (!ctx.config.apiKey) throw new NotLoggedInError(ctx.binName)
  return createApiClient({
    serverUrl: ctx.config.serverUrl,
    apiKey: ctx.config.apiKey,
    fetch: ctx.fetch,
  })
}

/** An unauthenticated client (health checks). */
export function publicClient(ctx: CommandContext): ApiClient {
  return createApiClient({ serverUrl: ctx.config.serverUrl, fetch: ctx.fetch })
}
