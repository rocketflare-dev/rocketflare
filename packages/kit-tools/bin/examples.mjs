#!/usr/bin/env node
/**
 * `pnpm examples` — list the kit's examples in this checkout, and remove them, or remove an
 * optional feature that carries a recipe (`feature-chat`, `feature-knowledge`).
 *
 *     pnpm examples [list]                     every example and removable feature, and what needs what
 *     pnpm examples remove <id…> [--apply]     the plan; --apply carries it out
 *     pnpm examples remove --all [--apply]     every present example (the kept ones and every
 *                                              feature excepted)
 *       --allow-dirty                          apply onto a tree with uncommitted changes
 *
 * An example is demo content an app deletes or replaces (`.claude/skills/rf-adapt/adapting.md` §2). What removing one
 * means is read from `.rocketflare.json` — its surface's `paths`, and its `remove` recipe: the
 * edits to files it does not own, the commands run after, the steps left for a person — so the
 * logic is `packages/kit-tools/src/plugins/internal/examples-lib.mjs` and this file only reads arguments, checks the tree and
 * runs what the plan says, the flag-cleanup migration included. The reference plugin is handed to `pnpm plugin remove`. Nothing is
 * written without `--apply`; with it, the plan is refused whole when any part of it is.
 *
 * Exit codes: 0 ok · 1 refused or failed · 2 usage.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatWritten } from '../src/gate/biome-run.mjs'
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

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

const USAGE = `usage: pnpm examples [list]
       pnpm examples remove <id…> | --all [--apply] [--allow-dirty] [--verbose]

  list                 every example in this checkout: present, removed or kept, and what needs what;
                       then the optional features it can remove (feature-chat, feature-knowledge)
  remove <id…>         print the plan for removing these examples or features; nothing is written
  remove --all         the same for every present example (a kept one, such as the threat model,
                       is never removed, and neither is a feature: name it)
    --apply            carry the plan out: plugins through pnpm plugin remove, then the deletes,
                       the edits, the formatting and the commands the recipes name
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
  if (rest[0] === 'list' || rest[0] === 'remove') args.command = rest.shift()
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
  if (args.command === 'remove' && args.all && args.ids.length)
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

let plan
try {
  plan = planRemoval(REPO_ROOT, manifest, { ids: args.ids, all: args.all })
} catch (error) {
  stop(1, `✖ ${error instanceof Error ? error.message : error}`)
}
if (!args.apply || plan.refused.length || plan.ids.length === 0) {
  process.stdout.write(renderPlan(REPO_ROOT, plan, { verbose: args.verbose }))
  process.exit(plan.refused.length ? 1 : 0)
}

if (!args.allowDirty) {
  const dirty = dirtyTree(REPO_ROOT)
  if (dirty !== '') {
    stop(
      1,
      'error: the git tree is not clean — commit or stash first, so the removal is one reviewable',
      'diff (or pass --allow-dirty). `git status --short` shows:',
      dirty
    )
  }
}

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
const formatted = formatWritten(REPO_ROOT, written, { warn: line => console.warn(line) })
if (formatted) console.log(`✔ ${formatted.replace(/ \(.*\)$/, '')}`)
for (const command of plan.run) {
  console.log(`→ ${command}`)
  runNode(command)
}
process.stdout.write(`\n${renderPlan(REPO_ROOT, plan, { applied: true, verbose: args.verbose })}`)
