#!/usr/bin/env node
/**
 * `pnpm plugin convert <id>`: turn an installed tree plugin (its three trees in the app) into a
 * plugin package, `packages/plugin-<id>/`, with its scaffold. `bin/plugin.mjs` hands `convert` to
 * this file.
 *
 *     pnpm plugin convert <id>                 the plan: every file placed, every import rewritten,
 *                                              what is left for the author by kind; writes nothing
 *     pnpm plugin convert <id> --apply         write it (refused on a dirty tree)
 *
 * Options: `--scope <@scope>` the package's scope (default the kit packages' own); `--version
 * <X.Y.Z>` the package's version (default the next major of the tree's); `--allow-dirty`; `--json`
 * the plan as JSON; `--root <dir>` another checkout (tests and tools).
 *
 * Every check runs before the first write; undo is git's (`git checkout -- . && git clean -fd`).
 * The plan and the writes: `src/plugins/convert/plan.mjs`; the rules: `plugin-convert.mjs`.
 *
 * Exit: 0 written, or the plan with nothing left for the author · 1 refused (nothing written) ·
 * 2 usage · 3 the plan (or the writes) leave items for the author, counted in the last line.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatWritten } from '../src/gate/biome-run.mjs'
import {
  applyConvert,
  ConvertRefusal,
  leftSummary,
  planConvert,
  renderConvertPlan,
} from '../src/plugins/convert/plan.mjs'
import { DEFAULT_SCOPE } from '../src/plugins/convert/rules.mjs'
import { exportPackage, packageUses } from '../src/plugins/package/plugin-package.mjs'
import { dirtyTree } from '../src/repository/git-lib.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'

const USAGE = `usage: pnpm plugin convert <id> [--apply] [--scope <@scope>] [--version <X.Y.Z>] [--allow-dirty] [--json] [--root <dir>]

  Turns the installed tree plugin <id> into packages/plugin-<id>/ and its scaffold.
  Prints the plan and writes nothing; --apply writes it (the git tree must be clean).
  The package is the next major of the tree's version unless --version names another; its
  plugin.json records no per-member hashes.

exit: 0 done, nothing left · 1 refused, nothing written · 2 usage · 3 done, items left for the author`

const HERE = path.dirname(fileURLToPath(import.meta.url))

function parseArgs(argv) {
  const args = {
    id: null,
    apply: false,
    scope: DEFAULT_SCOPE,
    version: null,
    allowDirty: false,
    json: false,
    root: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--help' || a === '-h') return { help: true }
    if (a === '--apply') args.apply = true
    else if (a === '--allow-dirty') args.allowDirty = true
    else if (a === '--json') args.json = true
    else if ((a === '--scope' || a === '--root' || a === '--version') && argv[i + 1]) {
      args[a.slice(2)] = a === '--root' ? path.resolve(argv[i + 1]) : argv[i + 1]
      i += 1
    } else if (!a.startsWith('-') && args.id === null) args.id = a
    else return { error: `unknown argument '${a}'` }
  }
  if (!args.id) return { error: 'which plugin? pnpm plugin convert <id>' }
  if (args.version !== null && !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(args.version)) {
    return { error: `--version must be X.Y.Z, not '${args.version}'` }
  }
  if (!/^@[a-z0-9][a-z0-9-._]*$/.test(args.scope.replace(/\/$/, ''))) {
    return { error: `--scope must be an npm scope (@name), not '${args.scope}'` }
  }
  return args
}

function main(argv) {
  const args = parseArgs(argv)
  if ('help' in args) {
    console.log(USAGE)
    return 0
  }
  if ('error' in args) {
    console.error(`plugin convert: ${args.error}\n\n${USAGE}`)
    return 2
  }
  const root = args.root ?? path.resolve(HERE, '../../..')
  // Two commands writing one checkout at once are refused; a plan takes no lock.
  if (args.apply) {
    try {
      takeTreeLock(root, `pnpm plugin convert ${argv.join(' ')}`)
    } catch (error) {
      if (!(error instanceof TreeLockBusy)) throw error
      console.error(error.message)
      return 1
    }
  }
  let plan
  try {
    plan = planConvert(root, args.id, { scope: args.scope, version: args.version })
  } catch (error) {
    if (error instanceof ConvertRefusal) {
      console.error(`plugin convert: ${error.message}`)
      return 1
    }
    throw error
  }
  if (args.apply && !args.allowDirty) {
    let dirty = ''
    try {
      dirty = dirtyTree(root)
    } catch {
      dirty = ''
    }
    if (dirty !== '')
      plan.problems.push(
        `the git tree is not clean (commit or stash first, or pass --allow-dirty):\n${dirty}`
      )
  }
  const left = leftSummary(plan)
  if (args.json) {
    console.log(
      JSON.stringify(
        {
          id: plan.id,
          package: plan.packageName,
          dir: plan.packageDir,
          placed: plan.placed,
          outside: plan.outside,
          exports: plan.exports,
          imports: plan.imports,
          left: plan.left,
          leftByKind: left.byKind,
          dependencies: plan.deps,
          version: plan.version,
          manifest: plan.manifest,
          barrels: plan.barrels,
          surface: plan.surface,
          hostPackageEdits: plan.hostPackageEdits,
          writes: [...plan.writes.keys()],
          deletes: plan.deletes,
          problems: plan.problems,
        },
        null,
        2
      )
    )
  } else console.log(renderConvertPlan(plan, { apply: args.apply }).trimEnd())
  if (plan.problems.length > 0) return 1
  if (args.apply) {
    const written = applyConvert(root, plan)
    formatWritten(
      root,
      written.filter(f => /\.(?:[cm]?[jt]sx?|json)$/.test(f)),
      { warn: m => console.error(m) }
    )
    if (!args.json) console.log(`✔ wrote ${written.length} file(s), removed ${plan.deletes.length}`)
    // Its release manifest, over the files as formatted, as `plugin export <dir>` writes it.
    const dir = path.join(root, plan.packageDir)
    try {
      exportPackage(dir, { uses: packageUses(dir), write: true, lister: 'walk' })
      if (!args.json) console.log(`✔ wrote ${plan.packageDir}/release.json`)
    } catch (error) {
      console.error(
        `note: no release.json written (${error instanceof Error ? error.message : String(error)}): run pnpm plugin export ${plan.packageDir}`
      )
    }
  }
  if (!args.json) {
    console.log(
      left.total === 0
        ? 'Nothing left for the author.'
        : `${left.total} item(s) left for the author: ${Object.entries(left.byKind)
            .map(([k, n]) => `${n} ${k}`)
            .join(', ')}`
    )
  }
  return left.total === 0 ? 0 : 3
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (error) {
  console.error(`plugin convert: ${error instanceof Error ? error.stack : String(error)}`)
  process.exitCode = 1
}
