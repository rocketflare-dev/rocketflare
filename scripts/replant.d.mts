/** Hand-written types for `replant.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const COMMANDS: Readonly<Record<string, string>>
export const USAGE: string
/** Run a command: its exit code. */
export function dispatch(command: string | undefined, argv: readonly string[]): Promise<number>
