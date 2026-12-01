/**
 * The declared plugin events (D42): every installed plugin's `SharedPlugin.events`, merged into one
 * name → definition table, and the types a caller names an event and its payload with.
 *
 * It lives server-side rather than as a sixth shared composer because nothing outside the Worker
 * needs the merged table: a plugin's UI and CLI already import their OWN event names from their
 * own shared entry, and the one client-facing contract (`GET /api/agents/bindable?event=`) takes
 * the name as a string the server checks here. It reads only the SHARED barrel, so a plugin may
 * reach it at module scope without the server-barrel cycle `plugins/CLAUDE.md` describes.
 *
 * `plugins.test.ts` (`eventDeclarationIssues`) and `pnpm plugin check` refuse a name that is not
 * `<plugin id>.<name>`, sits in `kit.`, or is declared twice; at runtime the first declaration wins.
 * The kit's own events (`KIT_EVENTS`: a run settled) are in the table first, so a unit subscribes
 * to them like any other; only the kit emits one (`emitKitEvent`).
 */
import { KIT_EVENTS } from '@rocketflare/shared/kit/agents'
import {
  type EventNameOf,
  type EventPayloadOf,
  eventNameProblem,
} from '@rocketflare/shared/plugins'
import { type SHARED_UNITS, sharedUnits } from '@rocketflare/shared/units'
import type { ZodTypeAny } from 'zod'

type InstalledShared = (typeof SHARED_UNITS)[number]

/** The kit's own events (`kit.…`), declared the way a plugin declares its own. */
const KIT_EVENT_SOURCE = { id: 'kit', label: 'Kit', events: KIT_EVENTS }
/** The id `plugin_events.source` records for an event the kit emits. */
export const KIT_EVENT_SOURCE_ID = 'kit:agents'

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

let definitions: ReadonlyMap<string, EventDefinition> | null = null

/** The merged table, built once per isolate. A malformed name is skipped (the gate refuses it). */
export function eventDefinitions(): ReadonlyMap<string, EventDefinition> {
  if (definitions) return definitions
  const table = new Map<string, EventDefinition>()
  for (const [name, schema] of Object.entries(KIT_EVENT_SOURCE.events)) {
    table.set(name, { name, source: KIT_EVENT_SOURCE_ID, schema })
  }
  for (const plugin of sharedUnits) {
    for (const [name, schema] of Object.entries(plugin.events ?? {})) {
      if (eventNameProblem(plugin.id, name) !== null || table.has(name)) continue
      table.set(name, { name, source: plugin.id, schema })
    }
  }
  definitions = table
  return table
}

export function eventDefinition(name: string): EventDefinition | undefined {
  return eventDefinitions().get(name)
}

export function isEventName(name: string): name is EventName {
  return eventDefinitions().has(name)
}

/** An event only the kit emits (`kit.…`): a unit's `emit` of one is refused. */
export function isKitEventName(name: string): boolean {
  return name.startsWith('kit.')
}
