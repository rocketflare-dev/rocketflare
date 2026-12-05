#!/usr/bin/env node
/**
 * `pnpm kit:own`: take a piece of a sealed package (the kit's `packages/kit-*`, or an installed
 * plugin's `packages/plugin-*`) as the app's own, or give it back. Every mode prints its plan and writes nothing until `--apply`, like `pnpm plugin` and
 * `pnpm examples`; running a mode twice is safe (the second run has nothing to do).
 *
 *     pnpm kit:own                                      what the app owns (and a 0.x `localEdits` converted)
 *     pnpm kit:own <package>/<file> copy-out [--to <app path>]
 *     pnpm kit:own <package> patch --reason "…" [--kind fix|change]
 *     pnpm kit:own <package> patch --save
 *     pnpm kit:own <package> eject --reason "…"         (or --all eject: every kit package)
 *     pnpm kit:own <piece> release [--discard]
 *       --apply    carry the plan out      --json    the plan (or what was done) as JSON
 *
 * The decisions, the record and the formats: `src/upgrade/own-lib.mjs`, `src/upgrade/ownership.mjs`.
 * Exit codes: 0 planned, applied or nothing to do · 1 refused · 2 usage.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyPlan, OWN_MODES, planJson, planOwn, renderPlan } from '../src/upgrade/own-lib.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'

const USAGE = `usage: pnpm kit:own [<piece> <mode>] [options] [--apply] [--json]

  pnpm kit:own                                   what this app owns
  pnpm kit:own <package>/<file> copy-out         copy one public module into the app
      [--to <app path>]                          (default: apps/web/src/own/<package>/…; kit-ui:
                                                 apps/web/src/ui/own/kit-ui/…; kit-cli: apps/cli/src/own/kit-cli/…)
  <package> is a kit package (kit-ui) or an installed plugin's (plugin-orders)
  pnpm kit:own <package> patch --reason "…"      open a package for a recorded patch
      [--kind fix|change]                        (fix: a kit bug worth reporting; change: the app's choice)
  pnpm kit:own <package> patch --save            save the edits into patches/<package>.patch
  pnpm kit:own <package> eject --reason "…"      take the whole package as the app's
  pnpm kit:own --all eject --reason "…"          every kit package (an installed plugin's stays sealed)
  pnpm kit:own <piece> release [--discard]       give a piece back to the release

  --apply    carry the plan out (without it, nothing is written)
  --json     print the plan, or what was done, as JSON

exit: 0 planned, applied or nothing to do · 1 refused · 2 usage`

function parseArgs(argv) {
  const args = {
    piece: null,
    mode: null,
    apply: false,
    json: false,
    all: false,
    save: false,
    discard: false,
  }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const value = () => {
      const v = argv[i + 1]
      if (v === undefined || v.startsWith('--')) return null
      i += 1
      return v
    }
    if (a === '--help' || a === '-h') return { help: true }
    else if (a === '--apply') args.apply = true
    else if (a === '--json') args.json = true
    else if (a === '--all') args.all = true
    else if (a === '--save') args.save = true
    else if (a === '--discard') args.discard = true
    else if (a === '--reason' || a === '--to' || a === '--kind' || a === '--root') {
      const v = value()
      if (v === null) return { error: `${a} needs a value` }
      args[a.slice(2)] = v
    } else if (a.startsWith('-')) return { error: `unknown option ${a}` }
    else positional.push(a)
  }
  if (args.all) {
    if (positional.length > 1)
      return { error: '--all takes the mode alone: pnpm kit:own --all eject' }
    args.mode = positional[0] ?? null
  } else if (positional.length === 1 && OWN_MODES.includes(positional[0])) {
    return { error: `name the piece: pnpm kit:own <package> ${positional[0]}` }
  } else if (positional.length > 2) {
    return { error: `one piece and one mode, got: ${positional.join(' ')}` }
  } else {
    args.piece = positional[0] ?? null
    args.mode = positional[1] ?? null
    if (args.piece && !args.mode)
      return { error: `name the mode: pnpm kit:own ${args.piece} ${OWN_MODES.join('|')}` }
  }
  if (args.save && args.mode !== 'patch')
    return { error: '--save goes with patch: pnpm kit:own <package> patch --save' }
  if (args.save && (args.reason || args.kind)) {
    return { error: '--save saves the edits; the reason was given when the patch was opened' }
  }
  if (args.to && args.mode !== 'copy-out') return { error: '--to goes with copy-out' }
  if (args.discard && args.mode !== 'release') return { error: '--discard goes with release' }
  return args
}

function main(argv) {
  const args = parseArgs(argv)
  if ('help' in args) {
    console.log(USAGE)
    return 0
  }
  if ('error' in args) {
    console.error(`kit:own: ${args.error}\n\n${USAGE}`)
    return 2
  }
  const root = args.root
    ? path.resolve(args.root)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
  // Two commands writing one checkout at once are refused; a plan takes no lock.
  if (args.apply) {
    try {
      takeTreeLock(root, `pnpm kit:own ${argv.join(' ')}`)
    } catch (err) {
      if (!(err instanceof TreeLockBusy)) throw err
      console.error(err.message)
      return 1
    }
  }
  const plan = planOwn(root, args)
  if (plan.status === 'refused' || plan.status === 'unchanged' || !args.apply) {
    if (args.json) console.log(JSON.stringify(planJson(plan), null, 2))
    else (plan.status === 'refused' ? console.error : console.log)(renderPlan(plan, args))
    return plan.status === 'refused' ? 1 : 0
  }
  const result = applyPlan(root, plan)
  if (args.json) console.log(JSON.stringify(planJson(plan, result), null, 2))
  else console.log(renderPlan(plan, args, result))
  return 0
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  console.error(`kit:own: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
  process.exitCode = 1
}
