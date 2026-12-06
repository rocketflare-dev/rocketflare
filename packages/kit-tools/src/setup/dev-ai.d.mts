/**
 * Hand-written types for `dev-ai.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there.
 */
export const DEV_WORKERS_AI: 'DEV_WORKERS_AI'
export type DevWorkersAiMode = 'on' | 'off'
export function devWorkersAiMode(
  env?: Record<string, string | undefined>,
  devVars?: Record<string, string | undefined>
): DevWorkersAiMode
export function devAiNote(mode: DevWorkersAiMode, tomlText: string): string | null
