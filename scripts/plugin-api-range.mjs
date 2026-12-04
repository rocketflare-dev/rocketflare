#!/usr/bin/env node
/**
 * The kit releases a plugin fits, by the hashes its manifest records: its recorded `uses` and
 * `hashes` against the API table (`packages/kit-tools/api.json`) of each release, oldest first,
 * and the oldest and newest release of the run the newest fit sits in. What the plugin
 * repositories' `plugin-matrix.yml` will run to choose the kit refs it tests against.
 *
 *   node scripts/plugin-api-range.mjs <plugin.json> [--table <version>=<file>]… [--tags]
 *                                     [--accept-changed] [--json]
 *
 *   --table <v>=<file>  a table from a file, as kit release <v> (repeatable)
 *   --tags              every `X.Y.Z` tag of this repository whose tree ships a table (the default
 *                       when no --table is given)
 *   --accept-changed    count a release where only the member's own signature changed (the notes
 *                       call it compatible) as a fit; a removed member never fits
 *
 * Kit-only (the rename deletes it): Node built-ins, `git`, and the table reader in kit-tools.
 * Exit 0 a range was found · 1 error · 2 usage · 3 no release fits.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  API_TABLE_FILE,
  apiRange,
  compareVersions,
  parseApiTable,
} from '../packages/kit-tools/src/plugins/internal/api-table.mjs'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const VERSION_RE = /^\d+\.\d+\.\d+$/

/** `git` stdout in the repository, or null when it refuses. */
function git(args) {
  try {
    return execFileSync('git', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch {
    return null
  }
}

/** `[{ version, text }]`: every release tag whose tree has the table. */
export function tablesFromTags() {
  const tags = (git(['tag', '--list']) ?? '')
    .split('\n')
    .map(t => t.trim())
    .filter(t => VERSION_RE.test(t))
    .sort(compareVersions)
  return tags.flatMap(version => {
    const text = git(['show', `${version}:${API_TABLE_FILE}`])
    return text === null ? [] : [{ version, text }]
  })
}

/** The range for one manifest over `[{ version, text }]`; throws on a table it cannot read. */
export function rangeOf(manifest, sources, options = {}) {
  const tables = sources.map(({ version, text }) => {
    const parsed = parseApiTable(text, { kitVersion: version })
    if (parsed.error) throw new Error(`the table for ${version} ${parsed.error}`)
    return { version, table: parsed.table }
  })
  return apiRange({ uses: manifest.uses, hashes: manifest.hashes }, tables, options)
}

/** The report, one line per release then the range. */
export function formatRange(id, range) {
  const lines = range.results.map(r => {
    const why = [
      ...(r.removed.length ? [`removed: ${r.removed.join(', ')}`] : []),
      ...(r.changed.length ? [`changed: ${r.changed.join(', ')}`] : []),
      ...(r.reason ? [r.reason] : []),
    ].join('; ')
    return `  ${r.fits ? '✔' : '✖'} ${r.version.padEnd(10)} ${r.status}${why ? ` — ${why}` : ''}`
  })
  lines.push(
    range.newest
      ? `${id} fits kit ${range.oldest} to ${range.newest}`
      : `${id} fits none of these kit releases`
  )
  return lines
}

const USAGE =
  'usage: node scripts/plugin-api-range.mjs <plugin.json> [--table <version>=<file>]… [--tags] [--accept-changed] [--json]'

function main(argv) {
  const files = []
  const sources = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--table') {
      const [version, tableFile] = (argv[++i] ?? '').split('=')
      if (!VERSION_RE.test(version ?? '') || !tableFile) {
        console.error('--table needs <X.Y.Z>=<file>')
        return 2
      }
      sources.push({ version, text: readFileSync(path.resolve(tableFile), 'utf8') })
    } else if (!a.startsWith('--')) files.push(a)
    else if (!['--tags', '--accept-changed', '--json'].includes(a)) {
      console.error(`unknown option ${a}\n${USAGE}`)
      return 2
    }
  }
  if (files.length !== 1) {
    console.error(USAGE)
    return 2
  }
  const manifest = JSON.parse(readFileSync(path.resolve(files[0]), 'utf8'))
  if (sources.length === 0 || argv.includes('--tags')) sources.push(...tablesFromTags())
  if (sources.length === 0) {
    console.error('no kit release here ships an API table, and no --table was given')
    return 1
  }
  const range = rangeOf(manifest, sources, { acceptChanged: argv.includes('--accept-changed') })
  if (argv.includes('--json')) console.log(JSON.stringify({ id: manifest.id, ...range }, null, 2))
  else console.log(formatRange(manifest.id ?? files[0], range).join('\n'))
  return range.newest ? 0 : 3
}

if (isEntry(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(`✖ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
