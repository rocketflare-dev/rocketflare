/** Hand-written types for `held-record.mjs` (the workspace has no `allowJs`). */

export const HELD_USAGE: string
export function heldCommand(rel?: string, options?: { resolved?: boolean }): string
export function parseHeldArgs(
  argv: string[]
): { path: string; reason: string; resolved: null | true | string } | { error: string }
export function recordHeld(
  root: string,
  input: { path: string; reason: string; resolved?: null | true | string }
): { exitCode: number; lines: string[] }
