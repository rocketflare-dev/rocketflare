/**
 * The upgrade rehearsal's parts (`scripts/rehearse-upgrade.mjs`): the scratch release built from
 * this checkout, the app's throwaway worktree, what an upgrade's report says (the porting-note
 * items before and after the step gates, conflicts, merged scaffold, suggestions, files taken
 * whole) and the summary written outside the kit. Kit-only (`scripts/**`).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { noteSteps, takenPaths } from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { otherTreeEnv } from './scratch-checkout.mjs'

/** The reason every rehearsal passes to `kit:release`'s skip flags. */
export const SKIP_REASON = 'upgrade rehearsal: a scratch release, never tagged upstream'

const sh = (cwd, cmd, args, { env, allowFail = false } = {}) => {
  const r = spawnSync(cmd, args, {
    cwd,
    env: env ?? otherTreeEnv(),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  if (r.status !== 0 && !allowFail) {
    const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-20).join('\n')
    throw new Error(`${cmd} ${args.join(' ')} exited ${r.status} in ${cwd}\n${tail}`)
  }
  return r
}
const git = (cwd, ...args) => sh(cwd, 'git', args).stdout.trim()
const WHO = ['-c', 'user.name=kit-rehearsal', '-c', 'user.email=kit-rehearsal@example.com']

// ---------------------------------------------------------------------------------------------
// Where things may go

const real = p => (existsSync(p) ? realpathSync(p) : path.resolve(p))
const inside = (child, parent) => {
  const rel = path.relative(real(parent), real(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * Why `out` may not hold the summary (it is inside the kit or an app checkout), or null. The
 * rehearsal writes nothing into either.
 */
export function outRefusal(out, { kitRoot, apps }) {
  if (inside(out, kitRoot)) return `--out ${out} is inside the kit checkout`
  const app = apps.find(a => inside(out, a))
  return app ? `--out ${out} is inside the app checkout ${app}` : null
}

// ---------------------------------------------------------------------------------------------
// The scratch release

/**
 * The commands that make a scratch release `version` of the kit at `sha` in `dir` (a clone): the
 * install, `kit:release` with every gate a rehearsal cannot run skipped loudly, the commit, the
 * check every upgrade makes of what it fetches, and a local tag. `[{ cmd, args }]`, in order.
 */
export function scratchReleaseSteps({ version, date }) {
  return [
    { cmd: 'pnpm', args: ['install', '--frozen-lockfile', '--prefer-offline'] },
    {
      cmd: process.execPath,
      args: [
        'scripts/release.mjs',
        version,
        '--date',
        date,
        '--skip-plugin-check',
        '--skip-matrix',
        SKIP_REASON,
        '--skip-plugins-gate',
        SKIP_REASON,
        '--skip-divergent',
        SKIP_REASON,
      ],
    },
    { cmd: 'git', args: ['add', '-A'] },
    { cmd: 'git', args: [...WHO, 'commit', '-qm', `Release ${version}`, '--no-verify'] },
    {
      cmd: process.execPath,
      args: ['packages/kit-tools/bin/upgrade.mjs', '--verify-release', '.'],
    },
    { cmd: 'git', args: [...WHO, 'tag', '-m', `Release ${version}`, version] },
  ]
}

/** Clone the kit at `kitRoot`'s HEAD into `dir` and cut `version` there, tagged locally. */
export function buildScratchRelease({ kitRoot, dir, version, date, env, say = () => {} }) {
  const sha = git(kitRoot, 'rev-parse', 'HEAD')
  sh(path.dirname(dir), 'git', ['clone', '--quiet', '--no-checkout', kitRoot, dir])
  git(dir, 'checkout', '--quiet', '--detach', sha)
  for (const step of scratchReleaseSteps({ version, date })) {
    say(`${step.cmd === process.execPath ? 'node' : step.cmd} ${step.args.slice(0, 3).join(' ')}`)
    sh(dir, step.cmd, step.args, { env })
  }
  return { dir, version, sha, commit: git(dir, 'rev-parse', 'HEAD') }
}

/**
 * A release `--kit` names, already built in `dir`: its commit (the tag `version` when it has one,
 * else its HEAD) and the version its `package.json` says there, as a built one is recorded.
 */
export function givenRelease(dir, version) {
  const tagged = sh(dir, 'git', ['rev-parse', '--verify', '--quiet', `${version}^{commit}`], {
    allowFail: true,
  })
  const commit = tagged.status === 0 ? tagged.stdout.trim() : git(dir, 'rev-parse', 'HEAD')
  const manifest = sh(dir, 'git', ['show', `${commit}:package.json`], { allowFail: true })
  let released = version
  try {
    released = JSON.parse(manifest.stdout).version ?? version
  } catch {}
  return { dir, version: released, sha: commit, commit, built: false }
}

// ---------------------------------------------------------------------------------------------
// The app's worktree

/** What the app checkout looks like, to prove the rehearsal left it as it was. */
export function checkoutState(app) {
  return {
    head: git(app, 'rev-parse', 'HEAD'),
    branch: sh(app, 'git', ['symbolic-ref', '-q', '--short', 'HEAD'], {
      allowFail: true,
    }).stdout.trim(),
    status: git(app, 'status', '--porcelain', '--untracked-files=all'),
    refs: git(app, 'for-each-ref', '--format=%(refname) %(objectname)'),
  }
}

/**
 * An app named on the command line: `<checkout>` (its HEAD) or `<checkout>@<ref>` (a branch, tag
 * or commit of it, rehearsed without switching the checkout). The `@` that splits is the last one
 * whose left side is a folder, so a path holding `@` still reads. `{ app, ref }`, `ref` 'HEAD' when
 * none is given.
 */
export function appSpec(arg, { isDir = p => existsSync(p) } = {}) {
  for (let i = arg.lastIndexOf('@'); i > 0; i = arg.lastIndexOf('@', i - 1)) {
    const app = path.resolve(arg.slice(0, i))
    const ref = arg.slice(i + 1)
    if (ref && isDir(app)) return { app, ref }
  }
  return { app: path.resolve(arg), ref: 'HEAD' }
}

/** `--env K=V` values as an object; a value without `=` or a bad name throws. */
export function envPairs(list = []) {
  const out = {}
  for (const pair of list) {
    const m = String(pair).match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s)
    if (!m) throw new Error(`--env takes NAME=value: ${pair}`)
    out[m[1]] = m[2]
  }
  return out
}

/** The commit `ref` names in the app checkout. */
export function refCommit(app, ref = 'HEAD') {
  return git(app, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)
}

/** A detached worktree of the app's `ref` (HEAD by default) at `dir`, the checkout untouched. */
export function addWorktree(app, dir, ref = 'HEAD') {
  git(app, 'worktree', 'add', '--quiet', '--detach', dir, `${ref}^{commit}`)
  return dir
}

/** Remove the worktree at `dir`, and only it: never `git worktree prune`, which is the app's. */
export function removeWorktree(app, dir) {
  sh(app, 'git', ['worktree', 'remove', '--force', dir], { allowFail: true })
}

// ---------------------------------------------------------------------------------------------
// What a report says

/** The note text with every step condition (`<!-- applies: … -->`) taken out. */
export function stripConditions(text) {
  return String(text).replace(/[ \t]*<!--\s*applies:[\s\S]*?-->/g, '')
}

/** What the upgrade made of each path, from a report: the planner's own `takenPaths`. */
export function takenFrom(report) {
  return takenPaths(report)
}

const paths = list => (list ?? []).map(f => f.path).sort()

/**
 * The rehearsal's figures from an upgrade's `report.json`: the porting-note items with the step
 * conditions stripped (what the notes would ask with no gate) and as listed, the steps by state,
 * conflicts, merged scaffold, suggestions, files taken whole, and the items by kind.
 */
export function reportMetrics(report) {
  const items = report.items ?? []
  const byKind = {}
  for (const i of items) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1
  const taken = takenFrom(report)
  let ungated = 0
  const steps = {}
  for (const n of report.notes ?? []) {
    ungated += noteSteps(stripConditions(n.howToApply ?? ''), taken).filter(
      s => s.state === 'todo'
    ).length
    for (const s of n.steps ?? []) steps[s.state] = (steps[s.state] ?? 0) + 1
  }
  const conflicts = report.packages?.conflicts ?? []
  return {
    status: report.status ?? null,
    from: report.from ?? null,
    to: report.to ?? null,
    refusals: (report.refusals ?? []).length,
    porting: {
      ungated,
      gated: items.filter(i => i.kind === 'porting-note').length,
      steps,
      warnings: items.filter(i => i.kind === 'porting-note' && i.warning).length,
    },
    conflicts: conflicts
      .filter(c => c.kind === 'conflict')
      .map(c => c.path)
      .sort(),
    conflictKept: conflicts
      .filter(c => c.kind === 'conflict-kept')
      .map(c => c.path)
      .sort(),
    packagesMerged: (report.packages?.merged ?? []).length,
    scaffoldMerged: paths(report.scaffold?.merged),
    scaffoldSuggestions: paths(report.scaffold?.suggestions),
    takeKit: paths(report.takeKit),
    items: items.length,
    itemsByKind: byKind,
  }
}

/** `.upgrade/<version>/report.json` of a checkout, or null. */
export function readReport(checkout, version) {
  const file = path.join(checkout, '.upgrade', version, 'report.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}

/** The gate's failing steps, from its output (`✖ <step> …` lines). */
export function gateFailures(text) {
  return [...String(text).matchAll(/^✖ ([^\n]+)$/gm)].map(m => m[1].trim()).slice(0, 10)
}

// ---------------------------------------------------------------------------------------------
// The summary

const list = xs => (xs?.length ? xs.map(x => `\`${x}\``).join(', ') : '—')

/** The run as markdown: one table over the apps, then each app's files. */
export function summaryMarkdown(run) {
  const lines = [
    `# Upgrade rehearsal: ${run.from ?? '?'} → ${run.version}`,
    '',
    `Kit ${run.kit.sha?.slice(0, 12) ?? '?'}${run.kit.version ? ` (${run.kit.version})` : ''}, scratch release ${run.kit.dir} (${run.kit.built ? 'built' : 'given'}), ${run.startedAt}.`,
    '',
    '| app | plan | porting items (ungated → gated) | conflicts | kept | merged scaffold | suggestions | taken whole | items | gate |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ]
  for (const a of run.apps) {
    const m = a.applied ?? a.plan
    const gate = a.gate ? (a.gate.code === 0 ? 'passed' : `failed (${a.gate.code})`) : 'not run'
    lines.push(
      `| ${a.name} | ${a.error ? `error` : (a.plan?.status ?? '—')} | ${a.plan ? `${a.plan.porting.ungated} → ${a.plan.porting.gated}` : '—'} | ${m?.conflicts.length ?? '—'} | ${m?.conflictKept.length ?? '—'} | ${m?.scaffoldMerged.length ?? '—'} | ${m?.scaffoldSuggestions.length ?? '—'} | ${m?.takeKit.length ?? '—'} | ${m?.items ?? '—'} | ${gate} |`
    )
  }
  for (const a of run.apps) {
    const m = a.applied ?? a.plan
    lines.push(
      '',
      `## ${a.name}`,
      '',
      `- checkout: \`${a.app}\`${a.ref && a.ref !== 'HEAD' ? ` \`${a.ref}\`` : ''} at ${a.head?.slice(0, 12) ?? '?'}`
    )
    if (a.error) lines.push(`- error: ${a.error}`)
    if (!m) continue
    const states = Object.entries(m.porting.steps)
      .map(([k, v]) => `${k} ${v}`)
      .join(' · ')
    lines.push(
      `- porting-note steps: ${states || '—'}`,
      `- conflicts: ${list(m.conflicts)}`,
      `- conflicts kept (the app's file): ${list(m.conflictKept)}`,
      `- scaffold merged: ${list(m.scaffoldMerged)}`,
      `- scaffold suggestions: ${list(m.scaffoldSuggestions)}`,
      `- taken from the kit: ${list(m.takeKit)}`,
      `- items by kind: ${
        Object.entries(m.itemsByKind)
          .map(([k, v]) => `${k} ${v}`)
          .join(' · ') || '—'
      }`
    )
    if (a.gate) {
      lines.push(
        `- gate: exit ${a.gate.code}${a.gate.failures.length ? `; ${a.gate.failures.join('; ')}` : ''}`
      )
    }
  }
  return `${lines.join('\n')}\n`
}
