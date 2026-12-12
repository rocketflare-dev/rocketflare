#!/usr/bin/env node
/**
 * The replant: how a 0.x copy of the kit crosses to 1.0. Kit-only: it runs from a checkout of the
 * kit (the workbench) against the copy's path, and is never installed into a copy.
 *
 *     node scripts/replant.mjs check <copy>          phase 0: every precondition (writes nothing)
 *     node scripts/replant.mjs inventory <copy>      phase 1: what the copy changed, as items
 *     node scripts/replant.mjs plant <copy>          phase 2: the branch, the worktree, the 1.0 tree
 *     node scripts/replant.mjs status <worktree>     the phases and items by state
 *     node scripts/replant.mjs refresh <worktree>    main's commits since the plant, as items
 *     node scripts/replant.mjs carry <worktree>      phase 3: the mechanical carries, a commit each
 *     node scripts/replant.mjs guidance <worktree>   the copy's own guidance text, to its 1.0 homes
 *     node scripts/replant.mjs tests <worktree>      the copy's tests, sorted by their 1.0 homes
 *     node scripts/replant.mjs next <worktree>       the item loop: the one item to work on now
 *                                    (--all: every open item of a kind, one row each)
 *     node scripts/replant.mjs done <worktree> <id>  the item loop: close it (a commit when it changed
 *                                    files, else a record the next commit carries), or set it aside
 *                                    (--batch <file>: many, one commit for those that changed files)
 *     node scripts/replant.mjs finish <worktree>     acceptance, the report, the skill removed
 *
 * Each command is `scripts/replant/<command>.mjs`, which exports `main(argv, io)` returning the
 * exit code (`io`: `{ log, warn }`, each taking lines). `plant` and `refresh` print a plan unless
 * given `--apply`. The design is `docs/plans/hybrid-kit-1-0-phase-b4.md`; how to run it,
 * `CONTRIBUTING.md` ("The replant").
 *
 * Exit codes: 0 ok · 1 refused or failed · 2 usage.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'replant')

/** The commands, each with its one line. */
export const COMMANDS = Object.freeze({
  check: 'phase 0: every precondition, each refusal with its way out (writes nothing)',
  inventory: "phase 1: the copy's changes to the kit and its own work, as items",
  plant: 'phase 2: a new branch and worktree with the 1.0 tree in the copy’s names',
  status: 'where a replant stands: its phases and its items by state',
  refresh: "the copy's main moved on: its new commits as items",
  carry: 'phase 3: the mechanical carries (tomls, brand, theme, names, hooks…), a commit each',
  rewrite: "the copy's own code onto the 1.0 tree: imports rewritten, the rest as items",
  'carry-migrations':
    "the database, before generating: the carried migrations take the kit's role name",
  'db-check': 'the database, after generating: refuses destructive SQL without a recorded reason',
  parity: 'the database, after migrating: two databases compared, row counts to policies',
  guidance:
    "the copy's own text in CLAUDE.md, rules, kit documents and rf-* skills, to its 1.0 homes",
  tests: "the copy's tests: unchanged kit tests dropped, changed ones by home, its own carried",
  plugins: "the copy's installed plugins: published ones in their tree shape, its own rewritten",
  next: 'the item loop: the one item to work on now (marks it doing), or --all of a kind',
  done: 'the item loop: close an item (a commit when it changed files, else a record the next commit carries), a --batch, or set one aside',
  finish: 'the end of the loop: acceptance, the report, the temporary skill removed',
})

/** A command whose module is not named after it. */
const MODULE_OF = Object.freeze({ tests: 'tests-sort', done: 'next-done' })

export const USAGE = `usage: node scripts/replant.mjs <command> [args] [--help]

${Object.entries(COMMANDS)
  .map(([name, line]) => `  ${name.padEnd(10)} ${line}`)
  .join('\n')}

\`node scripts/replant.mjs <command> --help\` for each. The copy's checkout and branches are never
written and nothing is pushed: the replant works on its own branch, in its own worktree.`

/**
 * Run `command` with `argv`: its exit code. A command whose module is not on this checkout yet
 * (`inventory` is built by its own slice) is a usage error naming the file, never a crash.
 */
export async function dispatch(command, argv) {
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(USAGE)
    return command ? 0 : 2
  }
  if (!Object.hasOwn(COMMANDS, command)) {
    console.error(`replant: unknown command '${command}'\n\n${USAGE}`)
    return 2
  }
  const file = path.join(HERE, `${MODULE_OF[command] ?? command}.mjs`)
  if (!existsSync(file)) {
    console.error(
      `replant: \`${command}\` is not on this checkout yet (${path.relative(process.cwd(), file)} is missing).`
    )
    return 2
  }
  const mod = await import(pathToFileURL(file).href)
  if (typeof mod.main !== 'function') {
    console.error(`replant: ${file} exports no main(argv, io)`)
    return 2
  }
  // A command that writes the worktree holds its tree lock while it runs (`replant/tree-lock.mjs`).
  const { holdTreeLock, lockedWorktree } = await import(
    pathToFileURL(path.join(HERE, 'tree-lock.mjs')).href
  )
  const held = await holdTreeLock(
    lockedWorktree(command, argv),
    ['node scripts/replant.mjs', command, ...argv].join(' ')
  )
  if (held.busy) {
    console.error(`replant ${command}: ${held.busy}`)
    return 1
  }
  try {
    return await mod.main(argv)
  } finally {
    held.release()
  }
}

if (isEntry(import.meta.url)) {
  try {
    process.exitCode = await dispatch(process.argv[2], process.argv.slice(3))
  } catch (err) {
    console.error(`replant: ${err instanceof Error ? err.stack : String(err)}`)
    process.exitCode = 1
  }
}
