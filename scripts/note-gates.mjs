#!/usr/bin/env node
/**
 * The porting-note gates, rehearsed: what the next release's note asks of an app born at an
 * earlier release, read through the upgrader's own step evaluation (`planUpgrade`, which runs
 * `gateNotes` and `noteSteps`) over the CURRENT fragments in `docs/upgrades/unreleased/`.
 *
 *   node scripts/note-gates.mjs [--from 1.5.0] [--edit <path>]... [--json] [--keep]
 *
 * It renames a copy of the kit at the tag `--from` (the release's own `rename.mjs`), folds the
 * fragments into `docs/upgrades/<next>.md` of a target tree made from this checkout's files, and
 * plans the upgrade twice: over the untouched app, and over the app with each `--edit` path
 * changed (a line appended, committed). For each it prints the note's steps by state and the
 * porting-note items the report would list. Writes nothing in the checkout; the scratch folder is
 * deleted unless `--keep`. The planning is `./lib/note-gates.mjs`'s.
 *
 * Kit repository only (`scripts/**` is `kitOnly`). Exit 0, or 1 when it cannot run.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import {
  editApp,
  nextVersion,
  noteSummary,
  planOver,
  releaseAt,
  renamedApp,
  targetTree,
} from './lib/note-gates.mjs'

function print(label, s) {
  console.log(`\n${label}: ${s.steps} steps, ${s.items} porting-note item(s)`)
  console.log(
    `  ${Object.entries(s.byState)
      .map(([k, v]) => `${k} ${v}`)
      .join(' · ')}`
  )
  for (const t of s.todo) {
    const why = t.warning ? `warning: ${t.warning}` : (t.applies ?? 'no condition')
    console.log(`  - [${why}] ${t.text.replace(/\s+/g, ' ').slice(0, 110)}`)
  }
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      from: { type: 'string', default: '1.5.0' },
      edit: { type: 'string', multiple: true, default: [] },
      json: { type: 'boolean', default: false },
      keep: { type: 'boolean', default: false },
    },
  })
  const version = nextVersion(values.from)
  const tmp = mkdtempSync(path.join(tmpdir(), 'note-gates-'))
  try {
    const base = releaseAt(values.from, path.join(tmp, 'base'))
    const target = targetTree(path.join(tmp, 'target'), version, values.from)
    const app = path.join(tmp, 'app')
    renamedApp(base, app)
    const out = {
      untouched: noteSummary(
        planOver({ root: app, base, target, work: path.join(tmp, 'w1') }),
        version
      ),
    }
    if (values.edit.length > 0) {
      editApp(
        app,
        Object.fromEntries(values.edit.map(rel => [rel, old => `${old}\n// an app's edit\n`]))
      )
      out.edited = noteSummary(
        planOver({ root: app, base, target, work: path.join(tmp, 'w2') }),
        version
      )
    }
    if (values.json) console.log(JSON.stringify(out, null, 2))
    else {
      print(`An app born at ${values.from}, untouched`, out.untouched)
      if (out.edited) print(`The same app, edited: ${values.edit.join(', ')}`, out.edited)
    }
    if (values.keep) console.log(`\nkept: ${tmp}`)
    return 0
  } finally {
    if (!values.keep) rmSync(tmp, { recursive: true, force: true })
  }
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  console.error(`error: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
}
