/**
 * The plugins job's path verdict, kept for `scripts/ci-local.mjs` until it reads every copy job's
 * verdict from `scripts/lib/job-paths.mjs`, the one declaration (where this rule now lives, beside
 * the other copy jobs'). Kit-only. Delete it with its last importer.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedFiles, jobVerdict, kitOnlyGlobs } from './job-paths.mjs'

export { changedFiles }

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * Whether the plugins job runs for a change: `{ run, reason, matched }`.
 * @param {string[] | null} changed  repo-relative paths, or null when there is no base (runs)
 */
export function pluginsJobVerdict(changed) {
  return jobVerdict('plugins', changed, { kitOnly: kitOnlyGlobs(REPO_ROOT) })
}
