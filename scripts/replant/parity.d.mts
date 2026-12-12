/**
 * Hand-written types for `parity.mjs` (the workspace has no `allowJs`). Keep in step with the
 * module; `apps/web/tests/kit-only/replant-database.test.ts` typechecks against this.
 */
import type { ParitySnapshot } from './parity-lib.mjs'

export function parseRoleMap(
  argv: string[],
  flag?: string,
  what?: string
): Record<string, string> | string
/** The table renames the explanations beside a migration declare. */
export function explainedRenames(migration: string): Record<string, string>
export function snapshotDatabase(
  url: string,
  env?: { readonly [key: string]: string | undefined }
): Promise<ParitySnapshot>
export function parity(
  argv: string[],
  env?: { readonly [key: string]: string | undefined }
): Promise<{ code: number; lines: string[] }>

/** The entry point form: prints the lines, returns the exit code. */
export function main(argv: string[]): Promise<number>
