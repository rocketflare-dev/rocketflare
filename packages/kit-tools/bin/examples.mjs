#!/usr/bin/env node
/**
 * `pnpm examples` — list the kit's examples in this checkout, add one the kit ships in
 * `packages/kit-examples` (HR, sales), remove one, or remove an optional feature that carries a
 * recipe (`feature-chat`, `feature-knowledge`).
 *
 *     pnpm examples [list]                     every example (added or not, present or removed)
 *                                              and removable feature, and what needs what
 *     pnpm examples add <id…> [--apply]        the plan for copying it in; --apply carries it out
 *     pnpm examples add --all [--apply]        every example not yet added
 *     pnpm examples remove <id…> [--apply]     the plan; --apply carries it out
 *     pnpm examples remove --all [--apply]     every present or added example (the kept ones and
 *                                              every feature excepted)
 *       --allow-dirty                          apply onto a tree with uncommitted changes
 *
 * Adding COPIES the example into the app's tree as the app's own domain, ids unchanged, and wires
 * it into the app's lists (`src/plugins/examples-add.mjs`): what the copy needs (sales
 * brings HR) comes with it, and the plan is refused when the app already holds a file it would
 * write. The `pnpm db:generate` that creates its tables is left to the person.
 *
 * What removing one means is read from the manifest (`packages/kit-tools/kit.json`, folded into
 * `.rocketflare.json`) — its surface's `paths`, and its recipe (`wiring` for an added example,
 * `remove` otherwise): the edits to files it does not own, the commands run after, the steps left
 * for a person — so the logic is `src/plugins/internal/examples-lib.mjs` and this file only reads
 * arguments, checks the tree and runs what the plan says, the flag-cleanup migration included. The
 * plan names each file of an added example that differs from the package's version. The
 * reference plugin is handed to `pnpm plugin remove`. Nothing is written without `--apply`; with
 * it, the plan is refused whole when any part of it is, and the tree lock is held.
 *
 * Exit codes: 0 ok · 1 refused or failed · 2 usage.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatText, formatWritten } from '../src/gate/biome-run.mjs'
import { planAdd, renderAddPlan, writeAdd } from '../src/plugins/examples-add.mjs'
import {
  listExamples,
  planRemoval,
  renderList,
  renderPlan,
  writeFlagMigration,
  writePlan,
} from '../src/plugins/internal/examples-lib.mjs'
import { dirtyTree } from '../src/repository/git-lib.mjs'
import { readManifest } from '../src/repository/internal/manifest.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

const USAGE = `usage: pnpm examples [list]
       pnpm examples add <id…> | --all [--apply] [--allow-dirty] [--verbose]
       pnpm examples remove <id…> | --all [--apply] [--allow-dirty] [--verbose]

  list                 every example in this checkout: added or not, present, removed or kept, and
                       what needs what; then the optional features it can remove
  add <id…>            print the plan for copying these examples (packages/kit-examples) into the
                       app as its own domains, with the ones they need; nothing is written
  add --all            the same for every example not yet added
  remove <id…>         print the plan for removing these examples or features; nothing is written
  remove --all         the same for every present or added example (a kept one, such as the threat
                       model, is never removed, and neither is a feature: name it)
    --apply            carry the plan out: add copies and wires, remove deletes and unwires (plugins
                       through pnpm plugin remove); then the formatting and the recipes' commands
    --allow-dirty      apply onto a tree with uncommitted changes
    --verbose          list each edit in a file, not just how many
`

function stop(code, ...lines) {
  ;(code === 0 ? console.log : console.error)(lines.join('\n'))
  process.exit(code)
}

function parseArgs(argv) {
  const args = {
    command: 'list',
    ids: [],
    all: false,
    apply: false,
    allowDirty: false,
    verbose: false,
  }
  const rest = [...argv]
  if (['list', 'add', 'remove'].includes(rest[0])) args.command = rest.shift()
  for (const a of rest) {
    if (a === '--all') args.all = true
    else if (a === '--apply') args.apply = true
    else if (a === '--allow-dirty') args.allowDirty = true
    else if (a === '--verbose') args.verbose = true
    else if (a === '--help' || a === '-h') stop(0, USAGE)
    else if (a.startsWith('-')) stop(2, `unknown option ${a}`, '', USAGE)
    else args.ids.push(a)
  }
  if (args.command === 'list' && (args.ids.length || args.all || args.apply))
    stop(2, '`list` takes no ids or flags', '', USAGE)
  if (args.command === 'remove' && !args.all && args.ids.length === 0)
    stop(2, 'name the examples or features to remove, or pass --all', '', USAGE)
  if (args.command === 'add' && !args.all && args.ids.length === 0)
    stop(2, 'name the examples to add, or pass --all', '', USAGE)
  if (args.command !== 'list' && args.all && args.ids.length)
    stop(2, 'pass ids or --all, not both', '', USAGE)
  return args
}

/** `node packages/kit-tools/bin/x.mjs args`, from the root, inheriting the terminal. */
function runNode(command) {
  const [bin, ...args] = command.split(' ')
  const r = spawnSync(bin === 'node' ? process.execPath : bin, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  })
  if (r.status !== 0) stop(1, `✖ ${command} failed (exit ${r.status ?? r.signal})`)
}

const args = parseArgs(process.argv.slice(2))
const { manifest } = readManifest(REPO_ROOT)
if (!manifest) stop(1, 'no .rocketflare.json here — this is not a copy of the kit')

if (args.command === 'list') {
  process.stdout.write(renderList(listExamples(REPO_ROOT, manifest)))
  process.exit(0)
}

/** Refuse a dirty tree (unless told), then hold the tree lock for the rest of the run. */
function beginWriting() {
  if (!args.allowDirty) {
    const dirty = dirtyTree(REPO_ROOT)
    if (dirty !== '') {
      stop(
        1,
        `error: the git tree is not clean — commit or stash first, so the ${args.command === 'add' ? 'addition' : 'removal'} is one reviewable`,
        'diff (or pass --allow-dirty). `git status --short` shows:',
        dirty
      )
    }
  }
  try {
    takeTreeLock(REPO_ROOT, `pnpm examples ${process.argv.slice(2).join(' ')}`)
  } catch (error) {
    if (!(error instanceof TreeLockBusy)) throw error
    stop(1, error.message)
  }
}

/** Format what was written, then run the recipes' commands. */
function finish(written, run) {
  const formatted = formatWritten(REPO_ROOT, written, { warn: line => console.warn(line) })
  if (formatted) console.log(`✔ ${formatted.replace(/ \(.*\)$/, '')}`)
  for (const command of run) {
    console.log(`→ ${command}`)
    runNode(command)
  }
}

if (args.command === 'add') {
  let added
  try {
    added = planAdd(REPO_ROOT, manifest, { ids: args.ids, all: args.all })
  } catch (error) {
    stop(1, `✖ ${error instanceof Error ? error.message : error}`)
  }
  if (!args.apply || added.refused.length || added.ids.length === 0) {
    process.stdout.write(renderAddPlan(added, { verbose: args.verbose }))
    process.exit(added.refused.length ? 1 : 0)
  }
  beginWriting()
  const written = writeAdd(REPO_ROOT, added)
  console.log(
    `✔ copied ${added.copies.length} files, edited ${written.length - added.copies.length}`
  )
  finish(written, added.run)
  process.stdout.write(`\n${renderAddPlan(added, { applied: true })}`)
  process.exit(0)
}

/** The host's Biome over one file's text, for the plan's "edited since it was added". */
const cache = new Map()
const format = (file, text) => formatText(REPO_ROOT, file, text, cache)

let plan
try {
  plan = planRemoval(REPO_ROOT, manifest, { ids: args.ids, all: args.all }, { format })
} catch (error) {
  stop(1, `✖ ${error instanceof Error ? error.message : error}`)
}
if (!args.apply || plan.refused.length || plan.ids.length === 0) {
  process.stdout.write(renderPlan(REPO_ROOT, plan, { verbose: args.verbose }))
  process.exit(plan.refused.length ? 1 : 0)
}

beginWriting()

// The plugins first, through their own command (it checks its own tree, so it is told this one's
// state was already checked).
for (const id of plan.plugins) {
  console.log(`→ pnpm plugin remove ${id} --apply`)
  runNode(`node packages/kit-tools/bin/plugin.mjs remove ${id} --apply --allow-dirty`)
}
// Read again once the plugins are gone, so the edits apply to the tree as it now stands.
const rest = plan.plugins.length
  ? planRemoval(REPO_ROOT, readManifest(REPO_ROOT).manifest, {
      ids: plan.ids.filter(id => !plan.plugins.includes(id)),
      all: false,
    })
  : plan
if (rest.refused.length) {
  stop(1, ...rest.refused.map(r => `✖ ${r}`))
}
const written = writePlan(REPO_ROOT, rest)
console.log(`✔ deleted ${rest.deletes.length} files, edited ${written.length}`)
// The flags the removed surfaces registered leave every database through a migration of their own.
const flagMigration = writeFlagMigration(REPO_ROOT, rest)
if (flagMigration)
  console.log(`✔ wrote ${flagMigration} (deletes the flags ${rest.flags.join(', ')})`)
finish(written, plan.run)
process.stdout.write(`\n${renderPlan(REPO_ROOT, plan, { applied: true, verbose: args.verbose })}`)
