/**
 * The integration registry: every governed unit's `integrations` (an app domain's or an installed
 * plugin's), validated together. A kit unit declares none. Like the knowledge entity types, it is
 * composed once per unit list and refuses a clash at start-up: two units declaring one id, or an
 * event named twice.
 */
import {
  type IntegrationAuthKind,
  type IntegrationDescriptor,
  MCP_INTEGRATION_ID,
} from '@rocketflare/kit-contracts/integrations'
import { eventDefinitions } from '@rocketflare/kit-core/events/internal/registry'
import { type CoreUnit, isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { type IntegrationDefinition, integrationProblems, outboundEventProblems } from './define'
import { configuredEnvironment, placedDefinition } from './placement'
import type { integrationInstallations } from './schema'

/** What the registry reads from a unit: the integrations it declares. */
export interface IntegrationUnit extends CoreUnit {
  readonly integrations?: readonly IntegrationDefinition[]
}

/** A declared integration with the unit that declares it. */
export interface RegisteredIntegration {
  readonly unit: string
  readonly definition: IntegrationDefinition
  /**
   * An integration an admin adds at run time (a remote MCP server, `mcp.ts`) brings its own OAuth
   * client instead of the installation's app: its client id (and secret, when a registration gave
   * one), the token requests' extra parameters (the RFC 8707 `resource`) and the one host its token
   * endpoint may be on. Absent for every declared integration. `issuer` is the authorization
   * server those are for, and `issuerCredential` the vault name a grant's own issuer is kept under:
   * a grant from another issuer is never refreshed here (MCP 2026-07-28: credentials are bound to
   * the authorization server that issued them).
   */
  readonly oauthClient?: {
    readonly app: () => Promise<{ readonly clientId: string; readonly clientSecret: string | null }>
    readonly issuer?: string
    readonly issuerCredential?: string
    readonly tokenParams: Readonly<Record<string, string>>
    readonly tokenHosts: readonly string[]
  }
}

const memo = new WeakMap<
  readonly IntegrationUnit[],
  { readonly seen: readonly IntegrationUnit[]; readonly composed: readonly RegisteredIntegration[] }
>()

/** Compose and validate; throws with every issue at once. */
export function composeIntegrations(
  units: readonly IntegrationUnit[]
): readonly RegisteredIntegration[] {
  const all = units
    .filter(isGovernedUnit)
    .flatMap(unit => (unit.integrations ?? []).map(definition => ({ unit: unit.id, definition })))
  const issues: string[] = []
  const seen = new Map<string, string>()
  const events = all.some(({ definition }) => definition.outbound)
    ? eventDefinitions(units as Parameters<typeof eventDefinitions>[0])
    : null
  for (const { unit, definition } of all) {
    for (const problem of [
      ...integrationProblems(definition),
      ...(events ? outboundEventProblems(definition, name => events.has(name)) : []),
    ]) {
      issues.push(`${unit}: integration "${definition.id}": ${problem}`)
    }
    const owner = seen.get(definition.id)
    if (owner) issues.push(`integration "${definition.id}" is declared by ${owner} and ${unit}`)
    else seen.set(definition.id, unit)
  }
  if (issues.length > 0) throw new Error(`integrations do not compose:\n- ${issues.join('\n- ')}`)
  return all
}

/**
 * Every governed unit's integrations, validated and memoised per unit list. The memo remembers the
 * units it composed and is dropped when the list holds others, so a list changed in place (a test's
 * fixture units spliced in and out) is never read through a stale composition.
 */
export function registeredIntegrations(
  units: readonly IntegrationUnit[]
): readonly RegisteredIntegration[] {
  const held = memo.get(units)
  if (held && held.seen.length === units.length && held.seen.every((u, i) => u === units[i])) {
    return held.composed
  }
  const composed = composeIntegrations(units)
  memo.set(units, { seen: [...units], composed })
  return composed
}

/** One registered integration by id, or undefined. */
export function registeredIntegration(
  units: readonly IntegrationUnit[],
  id: string
): RegisteredIntegration | undefined {
  return registeredIntegrations(units).find(i => i.definition.id === id)
}

/** An integration's name in a notice: its title, or "The MCP server" for a remote MCP server's connection. */
export function integrationTitle(units: readonly IntegrationUnit[], id: string): string {
  if (id === MCP_INTEGRATION_ID) return 'The MCP server'
  return registeredIntegration(units, id)?.definition.title ?? id
}

/** Whether a connection of `id` has a health check: a declared `health`, or a remote MCP server's session opening. */
export function hasHealthCheck(units: readonly IntegrationUnit[], id: string): boolean {
  const definition = registeredIntegration(units, id)?.definition
  return (
    id === MCP_INTEGRATION_ID || definition?.health !== undefined || definition?.mcp !== undefined
  )
}

/** What of an installation says whether the organisation's own app is saved. */
type OwnAppState = Pick<
  typeof integrationInstallations.$inferSelect,
  'appMode' | 'ownAppClientId' | 'ownAppSecretEnc'
>

/**
 * What a client reads of an integration: the card on the overview, and what connecting asks for.
 * `installation` is the organisation's: its own app makes an integration available where the
 * operator configured none.
 */
export function describeIntegration(
  entry: RegisteredIntegration,
  config: Readonly<Record<string, unknown>>,
  installation: OwnAppState | null = null
): IntegrationDescriptor {
  const { definition: def } = entry
  // The environment a new connection would be made in: its app and sign-in are what is configured.
  const environment = configuredEnvironment(def, config)
  const placeable = !def.environments || environment !== null
  const here = environment ? placedDefinition(def, { environment, keySetting: null }) : def
  const oauth = (here ?? def).auth.find(a => a.kind === 'oauth2')
  const apiKey = def.auth.find(a => a.kind === 'api_key')
  // The sign-in can be used when every OAuth app secret the operator would supply is configured,
  // when the organisation saved its own app, or when it needs none.
  const operatorApp = oauth?.operatorApp
  const ownApp =
    installation?.appMode === 'own_app' &&
    Boolean(installation.ownAppClientId) &&
    Boolean(installation.ownAppSecretEnc)
  const needsOwnApp =
    placeable &&
    oauth !== undefined &&
    !oauth.discover &&
    !(operatorApp && config[operatorApp.clientIdKey] && config[operatorApp.clientSecretKey])
  const signInReady = placeable && (!needsOwnApp || ownApp)
  return {
    id: def.id,
    unit: entry.unit,
    title: def.title,
    description: def.description,
    iconUrl: def.icon ?? null,
    auth: def.auth.map(a => a.kind) as IntegrationAuthKind[],
    oauthFlows: oauth ? [...oauth.flows] : [],
    ownership: def.ownership,
    many: def.many ?? false,
    credentialFields: apiKey ? [...apiKey.fields] : [],
    permissions: [...(def.permissions ?? [])],
    // A key needs no app: an integration that also takes one can be connected without the sign-in.
    available: placeable && (signInReady || def.auth.some(a => a.kind !== 'oauth2')),
    ...(needsOwnApp && { needsOwnApp: true as const }),
    ...(oauth && !signInReady && { signInUnavailable: true as const }),
    ...(oauth?.discover && { discoversSignIn: true as const }),
    ...(def.account && { limitsAccounts: true as const }),
    baseUrl: def.baseUrl ? { label: def.baseUrl.label, help: def.baseUrl.help } : null,
    webhooks: def.webhooks
      ? { mode: def.webhooks.mode, subscribes: Boolean(def.webhooks.subscribe) }
      : null,
    ...(def.mcp && {
      // A declared MCP integration's tools the model calls with no approval, chosen in code.
      usedWithoutAsking: def.mcp.tools
        .filter(t => t.approval === 'never')
        .map(t => ({ tool: t.name, surfaces: [...(t.surfaces ?? ['chat', 'agents'])] })),
    }),
  }
}
