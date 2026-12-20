/**
 * `systemActor(unit)`: the actor of work no person is behind. INTERNAL to the kit: an internal
 * entry (`INTERNAL_ENTRIES`), so neither an app's shell nor a plugin may import it, and a kit-only
 * scan fails any construction outside the dispatchers that hand it out — the job consumer, the
 * cron dispatcher, inbound email, event delivery, the agent run and the after-commit unit hooks
 * (`afterCommitFor` in `units/unit-hooks.ts`). Everything else RECEIVES one, on its context.
 */
import type { SystemActor } from './actor'

/** A unit id no system actor may be built for. */
export class SystemActorUnitError extends Error {
  constructor(unit: unknown) {
    super(`systemActor: ${JSON.stringify(unit)} is not a unit id`)
    this.name = 'SystemActorUnitError'
  }
}

/** The system actor of `unit`, optionally standing in for one person (`onBehalfOf`). */
export function systemActor(unit: string, options: { onBehalfOf?: string } = {}): SystemActor {
  if (typeof unit !== 'string' || unit.length === 0) throw new SystemActorUnitError(unit)
  return Object.freeze({
    kind: 'system',
    unit,
    ...(options.onBehalfOf ? { onBehalfOf: options.onBehalfOf } : {}),
  }) as SystemActor
}
