/** Hand-written types for `upgrade-run.mjs` (the workspace has no `allowJs`). */
import type { FileEntry } from './package-merge.mjs'
import type { comparePluginWithKit } from './plugin-compat.mjs'
import type { Formatter, UpgradePlan } from './upgrade-plan.mjs'

export const UPGRADE_ROOT_ENV: string
export const EXIT: Readonly<{ ok: 0; refused: 1; usage: 2 }>
export const USAGE: string
export function parseArgs(
  argv: string[],
  options?: { passThrough?: boolean }
):
  | {
      to: string | null
      apply: boolean
      gate: boolean
      fetch: boolean
      repo: string | null
      /** The kit commit to merge from, for an app that holds an unreleased kit. */
      base: string | null
      /** With `base`: the package files that are the app's own on purpose. */
      own: string[]
      /** Arguments this upgrader does not read, handed over to the target release's. */
      passThrough: string[]
    }
  | { help: true }
  | { error: string }
export function spawnRunner(root: string, options?: { timeoutMs?: number }): Runner
/** What a `biome check --write --reporter=json` run (`spawnSync`'s result) means. */
export function biomeOutcome(r: {
  status: number | null
  stdout?: string | null
  stderr?: string | null
  error?: Error
}): { status: number; error?: string }
export function writeEntry(
  root: string,
  w: { path: string; kind: string; bytes?: Buffer | null }
): void
export type Runner = (
  cmd: string,
  args: string[],
  options?: { capture?: boolean }
) => { status: number; error?: string | null; output?: string; timedOut?: boolean }
/** The `format` step: rewrite `files` (repository paths) in place. */
export type WrittenFormatter = (files: string[]) => { status: number; error?: string }
export const CAPTURE_TIMEOUT_MS: number
export function biomeInPlace(root: string): WrittenFormatter
export function runUpgrade(options: {
  root: string
  argv: string[]
  self: { version: string | null; toolsDir: string }
  handedOver?: boolean
  run?: Runner
  format?: Formatter
  handover?: boolean
  log?: (line: string) => void
  warn?: (line: string) => void
  afterWrite?: (index: number, rel: string) => void
  today?: string
  comparePlugin?: typeof comparePluginWithKit
  formatWritten?: WrittenFormatter
}): { exitCode: number; plan?: UpgradePlan; report?: { md: string; json: string } }
export function summaryLines(plan: UpgradePlan): string[]
export const UNSIGNED: string
export function runsCodeOutput(plan: UpgradePlan, rootRel: string): string[]
/** The package files listed as the app's own edits under `--base`. */
export function ownFilesOutput(
  check: { own: { path: string; missing: boolean }[] },
  base: string,
  target: string
): string[]
export function conflictsOutput(plan: UpgradePlan, rootRel: string): string[]
export function itemsLine(plan: UpgradePlan, options: { applied: boolean }): string
/** A reader of a package file at an earlier release: the base of a file the retired lock held. */
export function heldBaseReader(
  gitDir: string
): (version: string, rel: string) => { entry: FileEntry | null } | { error: string }
export function formatWrittenFiles(
  root: string,
  files: string[],
  formatWritten: (files: string[]) => { status: number; error?: string }
): { status: number; error?: string }
