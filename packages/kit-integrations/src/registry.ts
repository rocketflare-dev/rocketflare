/**
 * The integration registry: every governed unit's `integrations` (an app domain's or an installed
 * plugin's), validated together. A kit unit declares none. Like the knowledge entity types, it is
 * composed once per unit list and refuses a clash at start-up: two units declaring one id, or an
 * event named twice.
 */
import type {
  IntegrationAuthKind,
  IntegrationDescriptor,
} from '@rocketflare/kit-contracts/integrations'
import { type CoreUnit, isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { type IntegrationDefinition, integrationProblems } from './define'

/** What the registry reads from a unit: the integrations it declares. */
export interface IntegrationUnit extends CoreUnit {
  readonly integrations?: readonly IntegrationDefinition[]
}

/** A declared integration with the unit that declares it. */
export interface RegisteredIntegration {
  readonly unit: string
  readonly definition: IntegrationDefinition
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
  for (const { unit, definition } of all) {
    for (const problem of integrationProblems(definition)) {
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

/** What a client reads of an integration: the card on the overview, and what connecting asks for. */
export function describeIntegration(
  entry: RegisteredIntegration,
  config: Readonly<Record<string, unknown>>
): IntegrationDescriptor {
  const { definition: def } = entry
  const oauth = def.auth.find(a => a.kind === 'oauth2')
  const apiKey = def.auth.find(a => a.kind === 'api_key')
  // Available when every OAuth app secret the operator would supply is configured, or when the
  // integration needs none (a bring-your-own app can still connect).
  const operatorApp = oauth?.operatorApp
  const available =
    !oauth ||
    !operatorApp ||
    (Boolean(config[operatorApp.clientIdKey]) && Boolean(config[operatorApp.clientSecretKey]))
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
    available,
    baseUrl: def.baseUrl ? { label: def.baseUrl.label, help: def.baseUrl.help } : null,
  }
}
