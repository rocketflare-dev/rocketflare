/**
 * Hand-written types for `upgrade-drift.mjs` (the workspace has no `allowJs`). Keep in step with
 * the script; `apps/web/tests/kit-only/upgrade-drift.test.ts` typechecks against this.
 */
export type DriftVerdict = 'drift' | 'edited' | 'no-base' | 'no-ours'

export function classify(texts: { ours: string | null; base: string | null }): DriftVerdict
export function rejectedPaths(root: string): string[]
export function defaultFrom(
  manifest: { kit?: { commit?: string | null; version?: string | null } } | null | undefined
): string | null
export function parseArgs(argv: readonly string[]): {
  copy?: string
  to?: string
  from?: string
  ours?: string
  kitGit?: string
  paths: string[]
  take: boolean
  merge: boolean
  diff: boolean
  help?: boolean
}
export function main(
  argv: readonly string[],
  io?: { out?: (line: string) => void; err?: (line: string) => void }
): number
export function copyFormatter(
  copy: string,
  options?: {
    oursConfig?: string | null
    run?: (
      root: string,
      args: string[],
      options: object
    ) => { status: number | null; stdout?: string; error?: Error }
  }
):
  | { format(rel: string, text: string): string; via: 'copy' | 'ours'; cleanup(): void; error?: undefined }
  | { error: string }
