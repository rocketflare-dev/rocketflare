#!/usr/bin/env node
/**
 * `pnpm kit:boundaries` — the boundary lint over the future kit packages (kit repository only).
 *
 *   pnpm kit:boundaries            check against the four baselines: fail on a new violation,
 *                                  binding read, context crossing or internal import, on a
 *                                  baseline line that no longer occurs, and on any file not
 *                                  classified exactly once
 *   pnpm kit:boundaries --update   rewrite the four baselines from the tree (after fixing edges, or
 *                                  with a reviewed reason for a new one)
 *   pnpm kit:boundaries --report   the work inventory: sizes, edges by pair, top offenders, the
 *                                  split list (--top <n> lengthens the lists)
 *   pnpm kit:boundaries --matrix   the group-by-group import counts alone, legal and illegal (row
 *                                  imports column): what shows whether the order is right; then
 *                                  the same between the contexts of each package that has them
 *   pnpm kit:boundaries --json     the same report as JSON, plus every violation
 *
 * The map is `scripts/lib/kit-packages.mjs`, the rules `scripts/lib/kit-boundaries.mjs`, the
 * baselines `scripts/kit-boundaries-baseline.txt` (import edges) and
 * `scripts/kit-boundaries-bindings-baseline.txt` (package files reading a binding off `env`) and
 * `scripts/kit-boundaries-contexts-baseline.txt` (imports to a later context inside a package) and
 * `scripts/kit-boundaries-internal-baseline.txt` (imports from outside a package into a file that
 * is not one of its listed public modules, `PACKAGE_ENTRIES`). The gate runs the same check through
 * `apps/web/tests/kit-only/kit-boundaries.test.ts`.
 *
 * It also runs the conformance rule (`scripts/lib/kit-conformance.mjs`): every contract a sealed
 * caller depends on (`scripts/lib/kit-conformance-contracts.mjs`) has a marked conformance suite,
 * or a line in `scripts/kit-conformance-baseline.txt`, which only shrinks (`--update` removes
 * lines and never adds one).
 *
 * It also reports the wide-parameter measure (`scripts/lib/kit-wide-params.mjs`): the functions in
 * each kit package whose parameters name the app's whole `Database` or `AppConfig`. There are none
 * outside the named carriers (`CARRIERS` there, each with its reason). And the host-pair measure
 * (`scripts/lib/kit-host-pairs.mjs`): the functions taking the app's units and contracts as two
 * parameters where one `host` carries both, none outside its named exceptions and the ceilings of
 * packages not yet moved, and no route handing `unitsOf(c)` beside `contractsOf(c)`.
 *
 * And the actor rule (`scripts/lib/kit-actor-rule.mjs`): no public function of a server package
 * or a server-side plugin entry touches a tenant's data without an actor, apart from the named
 * exemptions (`ACTOR_EXEMPT`, each checked) and `scripts/kit-actor-baseline.txt`, which only
 * shrinks (`--update` removes lines and never adds one).
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  ACTOR_BASELINE_FILE,
  checkActorRule,
  formatActorBaseline,
  measureActorRule,
  pluginBarrelProblem,
  readActorBaseline,
  updatedActorBaseline,
} from './lib/kit-actor-rule.mjs'
import {
  analyse,
  BASELINE_FILE,
  BINDING_BASELINE_FILE,
  bindingReadLine,
  buildReport,
  CONTEXT_BASELINE_FILE,
  compareBaseline,
  entriesReport,
  formatBaseline,
  formatBindingBaseline,
  formatContextBaseline,
  formatContexts,
  formatEntries,
  formatInternalBaseline,
  formatMatrix,
  formatReport,
  INTERNAL_BASELINE_FILE,
  parseBaseline,
  violationLine,
} from './lib/kit-boundaries.mjs'
import {
  CONFORMANCE_BASELINE_FILE,
  formatConformanceBaseline,
  runConformance,
  updatedBaseline,
} from './lib/kit-conformance.mjs'
import {
  comparePairs,
  formatPairs,
  measureHostPairs,
  measurePairSites,
  PAIR_CEILINGS,
  PAIR_EXCEPTIONS,
} from './lib/kit-host-pairs.mjs'
import {
  CARRIERS,
  compareCarriers,
  formatMeasure,
  measureWideParams,
} from './lib/kit-wide-params.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const USAGE = 'usage: pnpm kit:boundaries [--update | --report [--top <n>] | --matrix | --json]'

function main(argv) {
  const args = new Set(argv)
  if (args.has('-h') || args.has('--help')) {
    console.log(USAGE)
    return 0
  }
  const topAt = argv.indexOf('--top')
  const top = topAt >= 0 ? Number(argv[topAt + 1]) : 25
  const known = new Set(['--update', '--report', '--matrix', '--json', '--top'])
  const unknown = argv.filter(
    (a, i) => a.startsWith('-') && !known.has(a) && argv[i - 1] !== '--top'
  )
  if (unknown.length > 0 || !Number.isInteger(top) || top < 1) {
    console.error(`kit:boundaries: unknown or bad option ${unknown[0] ?? '--top'}\n${USAGE}`)
    return 2
  }

  const result = analyse(ROOT)
  const wide = measureWideParams(ROOT, { files: result.files })
  const pairs = measureHostPairs(ROOT, { files: result.files })
  const pairSites = measurePairSites(ROOT, { files: result.files })
  const conformance = runConformance(ROOT, result)
  // The --report/--matrix/--json views do not judge anything; the actor rule runs for the check.
  const actorRule = () => {
    const baseline = readActorBaseline(ROOT)
    const measure = measureActorRule({ repoRoot: ROOT })
    const barrel = pluginBarrelProblem(measure)
    if (barrel) measure.problems = [...measure.problems, barrel]
    return { baseline, measure, check: checkActorRule(measure, baseline) }
  }
  if (args.has('--json')) {
    const report = buildReport(result)
    console.log(
      JSON.stringify(
        {
          ...report,
          wideParams: { ...wide, carriers: CARRIERS },
          hostPairs: {
            ...pairs,
            sites: pairSites,
            exceptions: PAIR_EXCEPTIONS,
            ceilings: PAIR_CEILINGS,
          },
          violations: result.violations.map(violationLine),
          bindingReadLines: result.bindingReads.map(bindingReadLine),
          contextLines: result.contextViolations.map(violationLine),
          internalLines: result.internalRatcheted.map(violationLine),
          pluginCrossings: result.pluginCrossings,
          stalePluginCrossings: result.stalePluginCrossings,
          conformance: {
            rows: conformance.rows,
            failing: conformance.failing,
            problems: conformance.problems,
          },
        },
        null,
        2
      )
    )
    return 0
  }
  if (args.has('--matrix')) {
    const report = buildReport(result)
    process.stdout.write(formatMatrix(report.matrix))
    if (report.contexts.length > 0) process.stdout.write(`\n${formatContexts(report.contexts)}`)
    return 0
  }
  if (args.has('--report')) {
    const report = buildReport(result)
    process.stdout.write(formatReport(report, { top }))
    process.stdout.write(
      `\nEntries per package (PACKAGE_ENTRIES / INTERNAL_ENTRIES in scripts/lib/kit-packages.mjs)\n${formatEntries(
        report.entries
      )
        .map(l => `  ${l}\n`)
        .join('')}`
    )
    process.stdout.write(
      `\nInternal imports (${INTERNAL_BASELINE_FILE}): ${result.internalRatcheted.length}\n${result.internalRatcheted
        .map(v => `  ${violationLine(v)} (${v.tier})\n`)
        .join('')}`
    )
    process.stdout.write(formatPluginCrossings(result).join(''))
    process.stdout.write(
      `\nWide parameters\n${formatMeasure(wide.counts)
        .map(l => `  ${l}\n`)
        .join('')}\nNamed carriers\n${CARRIERS.map(
        c => `  ${c.type} ${c.file}#${c.name}\n    ${c.reason}\n`
      ).join('')}`
    )
    process.stdout.write(
      `\nHost pairs\n  ${formatPairs(pairs.counts)}\n${pairs.functions
        .map(f => `  ${f.file}:${f.line} ${f.name} (${f.group})\n`)
        .join(
          ''
        )}${PAIR_EXCEPTIONS.map(e => `  exception ${e.file}#${e.name}\n    ${e.reason}\n`).join('')}`
    )
    return 0
  }

  const baselinePath = path.join(ROOT, BASELINE_FILE)
  const bindingPath = path.join(ROOT, BINDING_BASELINE_FILE)
  const contextPath = path.join(ROOT, CONTEXT_BASELINE_FILE)
  const internalPath = path.join(ROOT, INTERNAL_BASELINE_FILE)
  if (args.has('--update')) {
    fs.writeFileSync(baselinePath, formatBaseline(result.ratcheted))
    fs.writeFileSync(bindingPath, formatBindingBaseline(result.bindingRatcheted))
    fs.writeFileSync(contextPath, formatContextBaseline(result.contextViolations))
    fs.writeFileSync(internalPath, formatInternalBaseline(result.internalRatcheted))
    console.log(`kit:boundaries: wrote ${BASELINE_FILE} (${result.ratcheted.length} edges)`)
    console.log(
      `kit:boundaries: wrote ${BINDING_BASELINE_FILE} (${result.bindingRatcheted.length} binding reads)`
    )
    console.log(
      `kit:boundaries: wrote ${CONTEXT_BASELINE_FILE} (${result.contextViolations.length} context crossings)`
    )
    console.log(
      `kit:boundaries: wrote ${INTERNAL_BASELINE_FILE} (${result.internalRatcheted.length} internal imports)`
    )
    // Only shrinks: a contract newly failing is never added (the first write takes them all).
    const conformancePath = path.join(ROOT, CONFORMANCE_BASELINE_FILE)
    const kept = fs.existsSync(conformancePath)
      ? updatedBaseline(conformance.failing, conformance.baseline, conformance.committed)
      : conformance.failing
    fs.writeFileSync(conformancePath, formatConformanceBaseline(kept))
    console.log(
      `kit:boundaries: wrote ${CONFORMANCE_BASELINE_FILE} (${kept.length} contracts without a suite)`
    )
    const actors = actorRule()
    const keptActors = fs.existsSync(path.join(ROOT, ACTOR_BASELINE_FILE))
      ? updatedActorBaseline(actors.check, actors.baseline)
      : actors.check.failing
    fs.writeFileSync(path.join(ROOT, ACTOR_BASELINE_FILE), formatActorBaseline(keptActors))
    console.log(
      `kit:boundaries: wrote ${ACTOR_BASELINE_FILE} (${keptActors.length} public functions without an actor)`
    )
    const after = runConformance(ROOT, result)
    return Math.max(
      problemsExit(result),
      conformanceExit(after),
      actorExit(checkActorRule(actors.measure, keptActors))
    )
  }

  const read = file => (fs.existsSync(file) ? parseBaseline(fs.readFileSync(file, 'utf8')) : [])
  const { added, fixed } = compareBaseline(result.ratcheted, read(baselinePath))
  const reads = compareBaseline(result.bindingRatcheted, read(bindingPath), bindingReadLine)
  const contexts = compareBaseline(result.contextViolations, read(contextPath))
  const internals = compareBaseline(result.internalRatcheted, read(internalPath))
  let failed = problemsExit(result) !== 0
  if (added.length > 0) {
    failed = true
    console.error(`kit:boundaries: ${added.length} new import(s) cross a future package boundary:`)
    for (const line of added) console.error(`  + ${line}`)
    console.error(
      '  Import from an earlier package instead, or move the code (docs/plans/hybrid-kit-1-0.md §6).'
    )
  }
  if (fixed.length > 0) {
    failed = true
    console.error(
      `kit:boundaries: ${fixed.length} baseline line(s) no longer occur — record the fix:`
    )
    for (const line of fixed) console.error(`  - ${line}`)
    console.error('  Run `pnpm kit:boundaries --update` and commit the smaller baseline.')
  }
  if (reads.added.length > 0) {
    failed = true
    console.error(`kit:boundaries: ${reads.added.length} new binding read(s) in a package file:`)
    for (const line of reads.added) console.error(`  + ${line}`)
    console.error(
      '  Take it from the platform the caller hands you, or pass `env` along unread (docs/plans/hybrid-kit-1-0-step-5.md §2).'
    )
  }
  if (reads.fixed.length > 0) {
    failed = true
    console.error(
      `kit:boundaries: ${reads.fixed.length} binding-read baseline line(s) no longer occur — record the fix:`
    )
    for (const line of reads.fixed) console.error(`  - ${line}`)
    console.error('  Run `pnpm kit:boundaries --update` and commit the smaller baseline.')
  }
  if (contexts.added.length > 0) {
    failed = true
    console.error(
      `kit:boundaries: ${contexts.added.length} new import(s) from a context to a later one in its package:`
    )
    for (const line of contexts.added) console.error(`  + ${line}`)
    console.error(
      '  Import from an earlier context, take what you need as a parameter, or publish an event (`contexts` in scripts/lib/kit-packages.mjs).'
    )
  }
  if (contexts.fixed.length > 0) {
    failed = true
    console.error(
      `kit:boundaries: ${contexts.fixed.length} context baseline line(s) no longer occur — record the fix:`
    )
    for (const line of contexts.fixed) console.error(`  - ${line}`)
    console.error('  Run `pnpm kit:boundaries --update` and commit the smaller baseline.')
  }
  if (internals.added.length > 0) {
    failed = true
    console.error(
      `kit:boundaries: ${internals.added.length} new import(s) of a package file that is not one of its public modules:`
    )
    for (const line of internals.added) console.error(`  + ${line}`)
    console.error(
      "  Import a public module that offers it; if callers are meant to use the module, list it in its package's block of PACKAGE_ENTRIES (or, for other kit packages only, INTERNAL_ENTRIES) in scripts/lib/kit-packages.mjs. A plugin imports only the declared plugin entries."
    )
  }
  if (internals.fixed.length > 0) {
    failed = true
    console.error(
      `kit:boundaries: ${internals.fixed.length} internal-import baseline line(s) no longer occur — record the fix:`
    )
    for (const line of internals.fixed) console.error(`  - ${line}`)
    console.error('  Run `pnpm kit:boundaries --update` and commit the smaller baseline.')
  }
  for (const c of compareCarriers(wide.functions)) {
    failed = true
    if (c.problem === 'unjustified') {
      console.error(
        `kit:boundaries: ${c.file}:${c.line} ${c.name} (${c.group}) takes the whole ${c.type}, and is not a named carrier.`
      )
      console.error(
        "  Type the parameter with the package's view or slice (`KitDatabase`, `CoreConfig`…; docs/plans/hybrid-kit-1-0-step-6.md §6), or, if it hands the value on to code typed against the app's whole type, add it to CARRIERS in scripts/lib/kit-wide-params.mjs with that reason."
      )
    } else {
      console.error(
        `kit:boundaries: the carrier ${c.file}#${c.name} (${c.type}) matches no function: remove it from CARRIERS in scripts/lib/kit-wide-params.mjs.`
      )
    }
  }
  for (const p of comparePairs(pairs)) {
    failed = true
    if (p.problem === 'unjustified') {
      console.error(
        `kit:boundaries: ${p.file}:${p.line} ${p.name} (${p.group}) takes the units and the contracts as two parameters.`
      )
      console.error(
        '  Take one `host: HostSlice<K>` (`platform/host.ts`) naming the contract parts it reads; a caller passes `hostOf(c)`, its context or `kit` (docs/plans/hybrid-kit-1-0-step-8.md §4).'
      )
    } else if (p.problem === 'over-ceiling') {
      console.error(
        `kit:boundaries: ${p.group} has ${p.count} function(s) taking the units and the contracts apart, above its ceiling of ${p.ceiling} (PAIR_CEILINGS in scripts/lib/kit-host-pairs.mjs). Take one \`host\` instead.`
      )
    } else if (p.problem === 'stale-ceiling') {
      console.error(
        p.ceiling === 0
          ? `kit:boundaries: ${p.group} has a ceiling of 0 for functions taking the units and the contracts apart: remove it from PAIR_CEILINGS (scripts/lib/kit-host-pairs.mjs).`
          : `kit:boundaries: ${p.group} has ${p.count} function(s) taking the units and the contracts apart, below its ceiling of ${p.ceiling}: lower it in PAIR_CEILINGS (scripts/lib/kit-host-pairs.mjs), or remove it at 0.`
      )
    } else {
      console.error(
        `kit:boundaries: the host-pair exception ${p.file}#${p.name} matches no function: remove it from PAIR_EXCEPTIONS in scripts/lib/kit-host-pairs.mjs.`
      )
    }
  }
  for (const site of pairSites) {
    failed = true
    console.error(
      `kit:boundaries: ${site.file}:${site.line} hands unitsOf(c) beside contractsOf(c); pass hostOf(c) (api/middleware/host.ts) instead.`
    )
  }
  if (conformanceExit(conformance) !== 0) failed = true
  const actors = actorRule()
  if (actorExit(actors.check) !== 0) failed = true
  // Never a failure: an installed plugin's crossings are its own repository's business. Listed,
  // so a new one and a recorded one that no longer occurs are both seen.
  for (const line of formatPluginCrossings(result)) process.stdout.write(line)
  if (!failed) {
    for (const line of formatMeasure(wide.counts)) console.log(`kit:boundaries: ${line}`)
    console.log(`kit:boundaries: ${formatPairs(pairs.counts)}`)
    for (const line of formatEntries(entriesReport(result))) console.log(`kit:boundaries: ${line}`)
    const covered = conformance.rows.filter(r => r.status === 'covered').length
    // A route contract whose suite does not reach every caller yet: on the baseline, and counted.
    const partial = conformance.rows.filter(r => r.partial !== undefined).length
    console.log(
      `kit:boundaries: conformance — ${conformance.rows.length} contracts, ${covered} covered by a suite, ${conformance.baseline.length} without one (baseline${partial > 0 ? `; ${partial} of them with a suite that does not reach every caller yet` : ''})`
    )
    console.log(
      `kit:boundaries: actor rule — ${actors.check.failing.length} public functions without an actor (baseline), ${actors.measure.functions.filter(f => f.exempt).length} named exemptions`
    )
    console.log(
      `kit:boundaries: ok — ${result.files.length} files classified, ${result.ratcheted.length} known violations and ${result.bindingRatcheted.length} binding reads and ${result.contextViolations.length} context crossings and ${result.internalRatcheted.length} internal imports (baselines)`
    )
  }
  return failed ? 1 : 0
}

/**
 * The installed plugins' crossings (`analyse`'s `pluginCrossings`), each marked recorded or new
 * against `PUBLISHED_PLUGIN_CROSSINGS`, and the recorded ones an installed plugin no longer makes.
 * Nothing when no plugin is installed on top of the kit.
 */
function formatPluginCrossings(result) {
  const out = []
  const fresh = result.pluginCrossings.filter(c => !c.recorded)
  if (result.pluginCrossings.length > 0) {
    out.push(
      `kit:boundaries: ${result.pluginCrossings.length} installed-plugin import(s) past the entries (${fresh.length} not recorded in PUBLISHED_PLUGIN_CROSSINGS; never ratcheted):\n`
    )
    for (const c of result.pluginCrossings) {
      out.push(
        `  ${c.recorded ? 'recorded' : 'NEW     '} plugin:${c.plugin} -> ${c.target} (${c.tier}, ${c.importers.length} file(s))${c.recorded ? '' : `: ${c.importers[0]}`}\n`
      )
    }
  }
  for (const k of result.stalePluginCrossings) {
    out.push(
      `kit:boundaries: recorded crossing plugin:${k.plugin} -> ${k.target} no longer occurs: remove it from PUBLISHED_PLUGIN_CROSSINGS\n`
    )
  }
  return out
}

/** The actor rule's failures, stale lines and exemption problems, printed; 1 when there are any. */
function actorExit(check) {
  const lines = [
    ...check.failures.map(
      k =>
        `${k} touches a tenant's data with no actor: take one (a scope picking 'actor', the context, or an \`Actor\`), or state an exemption in ACTOR_EXEMPT`
    ),
    ...check.fixed.map(
      k =>
        `${k} no longer fails: run \`pnpm kit:boundaries --update\` and commit the smaller baseline`
    ),
    ...check.stale.map(
      e => `exemption ${e.file}#${e.name} exempts nothing (it passes, or is gone): remove it`
    ),
    ...check.problems,
  ]
  if (lines.length === 0) return 0
  console.error(`kit:boundaries: ${lines.length} actor rule problem(s):`)
  for (const l of lines) console.error(`  ${l}`)
  console.error('  The rule is scripts/lib/kit-actor-rule.mjs; the baseline only shrinks.')
  return 1
}

/** The conformance rule's problems, printed; 1 when there are any. */
function conformanceExit(conformance) {
  if (conformance.problems.length === 0) return 0
  console.error(`kit:boundaries: ${conformance.problems.length} conformance problem(s):`)
  for (const p of conformance.problems) console.error(`  ${p}`)
  console.error(
    "  The contracts are scripts/lib/kit-conformance-contracts.mjs; a suite is conformance('<id>', …) from @testkit/conformance."
  )
  return 1
}

function problemsExit(result) {
  let failed = false
  if (result.problems.length > 0) {
    failed = true
    console.error(`kit:boundaries: ${result.problems.length} file(s) the package map cannot place:`)
    for (const p of result.problems) {
      console.error(`  ${p.file}: ${p.error}${p.claims.length ? ` (${p.claims.join(', ')})` : ''}`)
    }
    console.error(
      '  Place each in scripts/lib/kit-packages.mjs; a moved package is its folder, its old paths hold only stubs, and its exports are its lists.'
    )
  }
  // Never baselined: a package that reaches the app does not compile on its own.
  if (result.escapes.length > 0) {
    failed = true
    console.error(`kit:boundaries: ${result.escapes.length} import(s) leave a package:`)
    for (const e of result.escapes) console.error(`  ${e.file}:${e.line} ${e.problem}`)
  }
  return failed ? 1 : 0
}

process.exitCode = main(process.argv.slice(2))
