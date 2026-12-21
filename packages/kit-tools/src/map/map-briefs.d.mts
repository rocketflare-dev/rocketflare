/** Hand-written types for `map-briefs.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { MapState, MapTicket } from './map-state.mjs'

export interface MapKind {
  phase: string
  model: 'haiku' | 'sonnet' | null
  read: string[]
  work?: string
}
export const KINDS: Readonly<Record<string, MapKind>>
export const TICKET_KINDS: readonly string[]
export function briefFor(state: MapState, ticket: MapTicket): string
