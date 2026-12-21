/** Hand-written types for `map-hooks.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { MapState } from './map-state.mjs'

export function takesOwnership(command: unknown): boolean
export function setOwner(root: string, sessionId: string): void
export function stopDecision(
  state: MapState | null,
  payload: { session_id?: string },
  unmet: () => string[]
): { exit: number; stdout?: string; stderr?: string }
