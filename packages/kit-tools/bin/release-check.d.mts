/**
 * Hand-written types for the exports of `release-check.mjs` that something else drives (the
 * workspace has no `allowJs`), the same arrangement as `release.d.mts` beside it.
 *
 * `main` is deliberately absent: it is the CLI, guarded by `isEntry(import.meta.url)`,
 * and nothing should be importing it.
 */
import type { Deployability } from '../src/upgrade/internal/upgrade-lib.d.mts'

export const USAGE: string

/** One porting note on disk: its version, and its path relative to the repository root. */
export interface ReleaseNote {
  version: string
  file: string
}

export interface ResolvedRepoRoot {
  /** Absolute. */
  root: string
  /** `argv` with `--repo-root <path>` removed, for the caller's own option loop. */
  rest: string[]
  /** A usage message, or null. Only `--repo-root` with no path produces one. */
  error: string | null
}

/**
 * Which repository is being released or checked: `--repo-root`, else the git toplevel of `cwd`,
 * else the directory the script lives in. `toplevel` is injected so the decision is testable
 * without a filesystem — `apps/web/tests/kit-only/release-root.test.ts` is what drives it.
 */
export function resolveRepoRoot(
  argv?: readonly string[],
  options?: {
    cwd?: string
    scriptRoot?: string
    toplevel?: (cwd: string) => string | null
  }
): ResolvedRepoRoot

export function releaseNotes(notesDir?: string, options?: { root?: string }): ReleaseNote[]

/** One pending porting-note fragment, `<notesDir>/unreleased/<slug>.md`. */
export interface NoteFragment {
  /** The filename, `<slug>.md`. */
  name: string
  /** Repo-root-relative. */
  file: string
  text: string
}
/** Every fragment of a notes directory, sorted by filename; its README is not one. */
export function listFragments(notesDir?: string, options?: { root?: string }): NoteFragment[]
/** The surface ids (and retired ones) a fragment is checked against, from the kit's manifest. */
export function fragmentCheckOptions(root?: string): {
  surfaceIds: string[] | null
  retiredSurfaceIds?: Record<string, string>
  files?: readonly string[] | null
  notRead?: readonly string[]
  /** The last release's text of a file, or null when it had none. */
  releasedText?: (file: string) => string | null
  manifestFile?: string
}
/**
 * Does a change carry its porting note in `notesDir`: an edit to `unreleased.md`, or at least one
 * fragment added or edited (and still present)? `problems` are the changed fragments' own.
 */
export function unreleasedVerdict(
  root: string,
  changed: readonly string[],
  notesDir?: string
): { noted: boolean; problems: string[]; warnings: string[] }

export function findPluginManifests(root?: string, options?: { maxDepth?: number }): string[]

export function deployable(root?: string): Deployability
/** One warning per deploy toml without a live `[ai]` binding. */
export function deployWarnings(root?: string): string[]

/** The five facts `versionOnlyProblems` decides on — see `versionOnly` for how each is read. */
export interface VersionOnlyFacts {
  /** HEAD's parent shas. */
  parents: string[]
  /** The named parent, resolved to a sha; null when it does not resolve. */
  parentSha: string | null
  /** `git diff --name-only --no-renames <parent> HEAD`. */
  changed: string[]
  /** The parent's root `package.json` text; null when it has none. */
  before: string | null
  /** HEAD's root `package.json` text; null when it has none. */
  after: string | null
}

/** Why HEAD is NOT only a root-`package.json` `"version"` bump over its one parent; empty = it is. */
export function versionOnlyProblems(facts: VersionOnlyFacts): string[]

export interface VersionOnly {
  /** The parent's sha, or null when it did not resolve. */
  parent: string | null
  problems: string[]
}

/** `versionOnlyProblems` over the committed HEAD of the checkout at `root`. `git` is injected. */
export function versionOnly(
  root: string,
  parent: string,
  options?: { git?: (root: string, args: string[]) => string | null }
): VersionOnly

/** Successful push / pull_request `ci.yml` runs on exactly `sha`, via `gh api`; null on any doubt. */
export function successfulCiRuns(
  repo: string,
  sha: string,
  options?: { exec?: (cmd: string, args: string[], opts: object) => string }
): number | null

/** deploy.yml `gated`: `sha`'s own green CI run, or a version-only bump over a green parent. */
export function gatedDecision(input: {
  sha: string
  runs: (sha: string) => number | null
  versionOnly: () => VersionOnly
}): { gated: boolean; reason: string }

/** The passing `ci.yml` run of this repository that recorded `tree`, via `gh api`; null on any doubt. */
export function gatedTreeRun(
  repo: string,
  tree: string,
  options?: { exec?: (cmd: string, args: string[], opts: object) => string }
): string | null

/** ci.yml: may a push take the verdict of an earlier run on the same files? */
export function treeGatedDecision(input: {
  tree: string
  event: string | undefined
  refType: string | undefined
  attempt: string | undefined
  find: (tree: string) => string | null
}): { gated: boolean; reason: string }

/**
 * What the ledger's gate answers, as far as this command reads it. The gate is the kit
 * repository's own library (`scripts/lib/ledger-diff.mjs`), loaded by its path when the tree has
 * it, so its types are not imported: a copy has neither.
 */
export interface LedgerGateResult {
  status: 'no-ledger' | 'no-baseline' | 'checked'
  problems: string[]
  notes: string[]
  diff: { changes: readonly unknown[] } | null
}

/** The ledger's gate, as this command calls it. */
export type LedgerGate = (options: {
  root: string
  ref: string | null
  nextVersion?: string | null
}) => Promise<LedgerGateResult>

/**
 * The export rule for a pull request (kit repository, a tree with a ledger): pushes each
 * violation onto `problems`; null when the tree has no ledger or no ledger lib.
 */
export function checkUnreleasedExports(
  root: string,
  problems: string[],
  options?: {
    ledgerRef?: string | null
    next?: string | null
    gate?: LedgerGate
    print?: (line: string) => void
  }
): Promise<LedgerGateResult | null>
