/** Hand-written types for `copy-tests.mjs` (no `allowJs`). */
export interface CopyTestSpec {
  env: string
  globs: { glob: string; why: string }[]
  rule: { why: string; test: (file: string, source: string) => boolean }
  extra: { file: string; why: string }[]
  leftOut: { glob: string; why: string }[]
}
export const WHOLE_GATE_JOBS: Readonly<Record<string, string>>
export const PACKAGE_TEST_JOBS: Readonly<
  Record<string, { env: string; steps: string; why: string }>
>
export const COPY_TESTS: Readonly<Record<'plugins', CopyTestSpec>>
export const CAUGHT: readonly { job: string; file: string; run: number }[]
export function webTestFiles(root: string): string[]
export function copyTestSelection(
  job: 'exit' | 'plugins',
  root: string,
  files?: string[]
): { lines: string[]; files: string[] }
