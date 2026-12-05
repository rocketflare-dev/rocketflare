/**
 * Hand-written types for `carry-migrations.mjs` (the workspace has no `allowJs`). Keep in step with
 * the module; `apps/web/tests/kit-only/replant-database.test.ts` typechecks against this.
 */

export function carryMigrationsCommand(argv: string[]): { code: number; lines: string[] }

/** The entry point form: prints the lines, returns the exit code. */
export function main(argv: string[]): number
