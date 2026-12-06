/**
 * When kit.yml's `plugins` job ("Gate with the CI plugins", the gate with every CI plugin
 * installed, about eight runner-minutes) has to run: only when a change can reach a plugin. Kit-only.
 *
 * ONE list, read by both places that decide: kit.yml's `kit-checks` job (through
 * `scripts/plugins-job.mjs --github-output`, whose `plugins` output the `plugins` job's `if:`
 * reads) and `pnpm ci:local` (scripts/ci-local.mjs, which skips the job the same way and runs it
 * anyway under `--plugins`). `pnpm kit:release` runs the job before every tag whatever changed.
 *
 * The decision fails OPEN: with no base to diff against (a push whose `before` is gone, a ref
 * that does not resolve) the job runs.
 */
import { spawnSync } from 'node:child_process'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'

/** Repo-relative globs (`**` crosses folders): a change to any of them runs the plugins job. */
export const PLUGINS_JOB_PATHS = Object.freeze([
  // What a plugin imports: the SDK, the contracts, the test kit, the CLI's plugin entries, the
  // host's plugin seam and barrels, and the build-time schema symbols (`@/db/schema/kit`).
  'packages/kit-sdk/**',
  'packages/kit-contracts/**',
  'packages/kit-testkit/**',
  'packages/kit-cli/src/plugins/**',
  'apps/web/src/plugins/**',
  'apps/cli/src/plugins/**',
  'packages/shared/src/plugins/**',
  'apps/web/src/db/schema/kit.ts',
  // The published plugin API, generated from those entries.
  'docs/ledger/**',
  'docs/plugin-api.md',
  'docs/plugin-surface.json',
  // What the job's own steps run: `pnpm plugin add` and its audit, the CI plugin list and its
  // reader, the manifest both read, the migration generator, and the dependency set they install.
  'packages/kit-tools/src/plugins/**',
  'packages/kit-tools/bin/plugin.mjs',
  'packages/kit-tools/bin/db-generate.ts',
  'packages/kit-tools/src/repository/internal/manifest.mjs',
  'packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs',
  '.rocketflare.json',
  '.github/ci-plugins.json',
  'scripts/default-plugins.mjs',
  'pnpm-lock.yaml',
  // The job itself and this decision.
  '.github/workflows/kit.yml',
  'scripts/plugins-job.mjs',
  'scripts/lib/plugins-job.mjs',
])

const PATTERNS = PLUGINS_JOB_PATHS.map(g => [g, globToRegExp(g)])

/**
 * Whether the plugins job runs for a change: `{ run, reason, matched }`.
 * @param {string[] | null} changed  repo-relative paths, or null when there is no base (runs)
 */
export function pluginsJobVerdict(changed) {
  if (changed === null) {
    return { run: true, reason: 'no base to diff against, so it runs (fails open)', matched: [] }
  }
  const matched = changed.filter(file => PATTERNS.some(([, re]) => re.test(file)))
  if (matched.length === 0) {
    return {
      run: false,
      reason: `none of the ${changed.length} changed file(s) is under a plugin path (scripts/lib/plugins-job.mjs)`,
      matched,
    }
  }
  const shown = matched.slice(0, 3).join(', ')
  const more = matched.length > 3 ? ` and ${matched.length - 3} more` : ''
  return { run: true, reason: `a plugin path changed: ${shown}${more}`, matched }
}

/**
 * The files that differ between `base` and `head` (`git diff --name-only`), or null when `base`
 * is missing, all zeros (a push that created the branch) or does not resolve.
 */
export function changedFiles(base, head = 'HEAD', { cwd } = {}) {
  if (!base || /^0+$/.test(base)) return null
  const r = spawnSync('git', ['diff', '--name-only', '--no-renames', base, head], {
    cwd,
    encoding: 'utf8',
  })
  if (r.status !== 0) return null
  return r.stdout.split('\n').filter(Boolean)
}
