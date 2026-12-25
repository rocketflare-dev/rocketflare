/**
 * The declared plugin events: every installed plugin's `SharedPlugin.events`, merged into one
 * name → definition table, and the types a caller names an event and its payload with.
 *
 * It lives server-side rather than as a sixth shared composer because nothing outside the Worker
 * needs the merged table: a plugin's UI and CLI already import their OWN event names from their
 * own shared entry, and the one client-facing contract (`GET /api/agents/bindable?event=`) takes
 * the name as a string the server checks here. The table is built from the unit list the caller
 * holds (each unit's `shared.events`), and the types from the kit's type registry
 * (`RegisteredUnits`): this module reads no barrel and no unit list of its own.
 *
 * `plugins.test.ts` (`eventDeclarationIssues`) and `pnpm plugin check` refuse a name that is not
 * `<plugin id>.<name>`, sits in `kit.`, or is declared twice; at runtime the first declaration wins.
 * The kit's own events (`KIT_EVENTS`: a run settled, a member joined or left, a notification
 * created) are in the table first, so a unit subscribes
 * to them like any other; only the kit emits one (`emitKitEvent`).
 */

import {
  integrationEventName,
  integrationEventSchema,
} from '@rocketflare/kit-contracts/integrations'
import {
  type EventNameOf,
  type EventPayloadOf,
  eventNameProblem,
  type SharedPlugin,
} from '@rocketflare/kit-contracts/plugins/types'
import { KIT_EVENTS, KIT_RUN_SETTLED_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import type { RegisteredUnits } from '@rocketflare/kit-contracts/registry/registry'
import type { ZodTypeAny } from 'zod'

/** The registered units that are plugins or domains (the example agents' unit declares no events). */
type InstalledShared = Extract<RegisteredUnits[number], SharedPlugin>

/** The kit's own events (`kit.…`), declared the way a plugin declares its own. */
const KIT_EVENT_SOURCE = { id: 'kit', label: 'Kit', events: KIT_EVENTS }
/** The id `plugin_events.source` records for an event the kit emits about a run. */
export const KIT_EVENT_SOURCE_ID = 'kit:agents'
/** The same for the events kit-core emits: about a member, or a notification. */
const CORE_EVENT_SOURCE_ID = 'kit:core'

/** The kit's event names: subscribed to like any other, emitted only by the kit. */
export type KitEventName = EventNameOf<typeof KIT_EVENT_SOURCE>

/** Every event name a unit may subscribe to: the kit's and every installed plugin's. */
export type EventName = EventNameOf<InstalledShared | typeof KIT_EVENT_SOURCE>

/** The names a unit may EMIT: every installed plugin's, never the kit's. `never` while none. */
export type PluginEventName = Exclude<EventName, KitEventName>

/** The parsed payload of event `E`, as its declaration's schema outputs it. */
export type EventPayload<E extends EventName> = EventPayloadOf<
  InstalledShared | typeof KIT_EVENT_SOURCE,
  E
>

export interface EventDefinition {
  name: string
  /** The plugin that declares it. */
  source: string
  schema: ZodTypeAny
}

/**
 * What the table reads from a unit: the events its shared half declares. A plugin's or a domain's
 * server half carries that half as `shared`; the kit's own units carry none.
 */
export interface EventSourceUnit {
  readonly id: string
  readonly shared?: Pick<SharedPlugin, 'id' | 'events'>
  /**
   * The integrations a unit declares (`kit:integrations`): each one's `events` are the events its
   * webhook deliveries become, registered as `<integration id>.<name>`.
   */
  readonly integrations?: readonly {
    readonly id: string
    readonly events?: Readonly<Record<string, ZodTypeAny>>
  }[]
}

const tables = new WeakMap<readonly EventSourceUnit[], ReadonlyMap<string, EventDefinition>>()

/**
 * The merged table over `units` (the caller's `kit.units` / `ctx.units` / `unitsOf(c)`), built
 * once per list. The kit's events first, then each unit's in list order; a malformed name is
 * skipped (the gate refuses it) and the first declaration of a name wins.
 */
export function eventDefinitions(
  units: readonly EventSourceUnit[]
): ReadonlyMap<string, EventDefinition> {
  const cached = tables.get(units)
  if (cached) return cached
  const table = new Map<string, EventDefinition>()
  for (const [name, schema] of Object.entries(KIT_EVENT_SOURCE.events)) {
    const source = name === KIT_RUN_SETTLED_EVENT ? KIT_EVENT_SOURCE_ID : CORE_EVENT_SOURCE_ID
    table.set(name, { name, source, schema })
  }
  for (const unit of units) {
    const declared = unit.shared
    for (const [name, schema] of Object.entries(declared?.events ?? {})) {
      if (!declared || eventNameProblem(declared.id, name) !== null || table.has(name)) continue
      table.set(name, { name, source: declared.id, schema })
    }
    // An integration's declared events: `<integration id>.<name>`, each carrying where it came
    // from. The integration's id names them, not the unit's, so a unit may declare several.
    for (const integration of unit.integrations ?? []) {
      for (const [short, schema] of Object.entries(integration.events ?? {})) {
        const name = integrationEventName(integration.id, short)
        if (table.has(name)) continue
        table.set(name, {
          name,
          source: declared?.id ?? unit.id,
          schema: integrationEventSchema(schema),
        })
      }
    }
  }
  tables.set(units, table)
  return table
}

export function eventDefinition(
  units: readonly EventSourceUnit[],
  name: string
): EventDefinition | undefined {
  return eventDefinitions(units).get(name)
}

export function isEventName(units: readonly EventSourceUnit[], name: string): name is EventName {
  return eventDefinitions(units).has(name)
}

/** An event only the kit emits (`kit.…`): a unit's `emit` of one is refused. */
export function isKitEventName(name: string): boolean {
  return name.startsWith('kit.')
}
