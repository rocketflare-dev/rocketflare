/**
 * The upgrade's report: `.upgrade/<version>/report.md` for a person and `report.json` for an agent,
 * both from one plan (`./upgrade-plan.mjs`). One section per class of change, each listing exactly
 * the files it names; a class with nothing in it is left out of the Markdown and kept, empty, in
 * the JSON. The JSON's shape is fixed in 1.0.0 (`format: 1`): a field may be added, never renamed
 * or given another meaning. Its `items` is the contract with the agent applying the upgrade: what
 * is left, each with a kind, its files and the diff or conflict, held package files first, then
 * plugins, then scaffold diffs (`planItems` in `./upgrade-plan.mjs`).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { formatJson } from '../repository/json-format.mjs'
import { repoPathProblem } from '../repository/repo-paths.mjs'
import { compareVersions } from './internal/upgrade-lib.mjs'

/** Undo for an upgrade that wrote files: git alone, since the tree was clean when it began. */
export const UNDO = 'git checkout -- . && git clean -fd'

/** What authenticates a release, said once in every report. */
export const AUTHENTICATION =
  "The release was checked against its own release.json: every kit package's files present, none extra, each hashing as listed. That proves the download is whole; it does not prove who published it, because kit releases are not signed (signing is planned with the long-term-support versions). Compare the commit above with the release's published commit if that matters here."

/** The report as JSON: the plan less the bytes it would write. */
export function reportJson(plan, extra = {}) {
  const { writes, diffs, ...rest } = plan
  return {
    ...rest,
    writes: writes.map(w => ({ path: w.path, kind: w.kind, section: w.section })),
    diffs: diffs.map(d => d.path),
    authentication: AUTHENTICATION,
    undo: plan.status === 'plan' || plan.status === 'refused' ? null : UNDO,
    ...extra,
  }
}

const list = (items, line) => items.map(i => `- ${line(i)}`)

/**
 * The clean merges `mergeBreaks` checked by line count alone, grouped by why: `[[why, paths]]`.
 * Shared by the report and the plan's output, which says it once.
 */
export function lineCountGroups(entries) {
  const by = new Map()
  for (const e of entries) by.set(e.why, [...(by.get(e.why) ?? []), e.path])
  return [...by]
}
const code = s => `\`${s}\``

/** Where a left-alone file sits, in the words of the report's scaffold sections. */
const LEFT_ALONE = Object.freeze({
  changedByApp: 'the app changed it',
  ownSinceBirth: "it is the app's own since birth",
  keptRemovedByKit: 'the release removes it, and the app changed it',
  appFileThere: 'new in the release, and the app has its own file there',
})

/** The heading of the section listing the files that run code, in the report and the plan's output. */
export const RUNS_CODE_HEADING = 'Files that run code'
export const RUNS_CODE_INTRO =
  "These files run on their own trigger, not through the app's imports. One replaced or added runs the release's content the next time its trigger fires; one left alone keeps the app's, and the kit's change is in its diff. Read each before `--apply`."

/**
 * The lines of the "Files that run code" section, one item per file (with the scripts or the build
 * command that changed beneath it), or none when the list is empty. `at` renders a diff's path.
 */
export function runsCodeLines(entries, at = p => code(p)) {
  const out = []
  for (const e of entries) {
    const what =
      e.change === 'replaced'
        ? 'replaced (the app had not changed it)'
        : e.change === 'added'
          ? 'added by the release'
          : e.change === 'removed'
            ? 'removed (the app had not changed it)'
            : `left alone (${LEFT_ALONE[e.scaffold] ?? e.scaffold}); the kit's change is ${e.diff ? at(e.diff) : 'not written'}`
    out.push(`- ${code(e.path)}: ${what}. Runs: ${e.trigger}.`)
    for (const c of e.scripts ?? []) {
      out.push(
        `  - script ${code(c.script)}: ${c.from === null ? '(none)' : code(c.from)} → ${c.to === null ? '(removed)' : code(c.to)}`
      )
    }
    if (e.build) {
      out.push(
        `  - \`[build]\`: ${e.build.from === null ? '(none)' : code(e.build.from.replaceAll('\n', ' ⏎ '))} → ${e.build.to === null ? '(removed)' : code(e.build.to.replaceAll('\n', ' ⏎ '))}`
      )
    }
  }
  return out
}

/** The heading of the plugins section, in the report and the plan's output. */
export const PLUGINS_HEADING = 'Installed plugins'
export const PLUGINS_INTRO =
  "A kit upgrade never writes a plugin package or its row in the lock. Each installed plugin is checked against the release's kit members: one that uses a member the release removed or broke is an item to settle (upgrade the plugin, fix it, or remove it); the gate's typecheck shows where."

/** One line per installed plugin: its fit with the release, the members named where it fails. */
export function pluginLines(plan) {
  return (plan.plugins ?? []).map(p => {
    const name = `${p.id}${p.version ? ` ${p.version}` : ''} (${code(`packages/${p.package}`)})`
    if (p.status === 'compatible') return `- ${name}: fits ${plan.to}`
    if (p.status === 'cannot-compare')
      return `- ${name}: warning, cannot compare: ${p.reason ?? 'no reason given'}`
    const members = p.members.map(m => `${code(m.member)} (${m.change})`).join(', ')
    const ways = (p.ways ?? []).map(w => `\n  - ${w}`).join('')
    return `- ${name}: does not fit ${plan.to}${members ? `: ${members}` : ''}${p.reason ? ` (${p.reason})` : ''}${ways}`
  })
}

/** One step under a new number, its continuation lines indented beneath it. */
const numberedStep = (text, i) => {
  const [first, ...rest] = text.split('\n')
  return [`${i + 1}. ${first}`, ...rest]
}

/**
 * A note's "How to apply" for this app: the steps left to a person, numbered; the steps whose
 * every named file this upgrade took whole, listed apart as done; the ones asking for nothing, or
 * only to take what the upgrade took, counted and left out. A note read without steps (a plan
 * from an older upgrader) is shown as written.
 */
export function howToApplyLines(note) {
  if (!Array.isArray(note.steps)) return note.howToApply ? [note.howToApply, ''] : []
  const todo = note.steps.filter(s => s.state === 'todo')
  const done = note.steps.filter(s => s.state === 'done')
  const none = note.steps.filter(s => s.state === 'none')
  const out = []
  if (todo.length) {
    out.push(
      ...todo.flatMap((s, i) => [
        ...numberedStep(s.text, i),
        ...(s.left ?? []).map(l => `   - Not done by the upgrade, the app's lines differ: ${l}.`),
      ]),
      ''
    )
  } else out.push('Nothing is left for a person to do.', '')
  if (done.length) {
    out.push(
      `Done by this upgrade: ${done.length === 1 ? 'this step' : `these ${done.length} steps`}. Each names only files the upgrade replaced or added whole, so the release's version, which carries the change, is in place, or the upgrade made the step's edit itself where the app's lines were still the kit's (listed under "Porting-note steps the upgrade made").`,
      '',
      ...done.flatMap(s => {
        const [first, ...rest] = s.text.split('\n')
        return [`- ${first}`, ...rest]
      }),
      ''
    )
  }
  if (none.length) {
    out.push(
      `Left out: ${none.length} step${none.length === 1 ? '' : 's'} asking for nothing, or only to take what this upgrade took (${code(note.path)} has them all).`,
      ''
    )
  }
  return out
}

/** The report as Markdown. `diffDir` is where the diffs it names were written, relative to root. */
export function reportMarkdown(plan, { diffDir, run = null } = {}) {
  const at = p => code(`${diffDir}/${p}`)
  const out = []
  const title =
    plan.status === 'refused'
      ? `# Upgrade ${plan.from} → ${plan.to}: refused`
      : plan.status === 'plan'
        ? `# Upgrade ${plan.from} → ${plan.to}: the plan`
        : `# Upgrade ${plan.from} → ${plan.to}`
  out.push(title, '')
  out.push(`Release ${plan.to} is commit ${code(plan.commit ?? 'unknown')}. ${AUTHENTICATION}`, '')
  if (plan.from === plan.to && plan.fromCommit && plan.fromCommit !== plan.commit) {
    out.push(
      `Release ${plan.to} was cut again after this app took it: the app is on commit ${code(plan.fromCommit)}, the release is now ${code(plan.commit)}. Its own porting note is read in full below.`,
      ''
    )
  }
  if (plan.source?.override) {
    out.push(
      `Read from ${code(plan.source.repo)}, given with \`--repo\` for this run only: \`.rocketflare.json\` \`kit.repo\` is unchanged.`,
      ''
    )
  }
  if (plan.status === 'refused') {
    out.push('Nothing in the app was written.', '')
    for (const r of plan.refusals) {
      out.push(`## Refused: ${r.reason}`, '')
      if (r.details.length) out.push('```', ...r.details, '```', '')
      if (r.ways.length) out.push('Ways out:', '', ...list(r.ways, w => w), '')
    }
    const plugins = pluginLines(plan)
    if (plugins.length) out.push(`## ${PLUGINS_HEADING}`, '', PLUGINS_INTRO, '', ...plugins, '')
    return `${out.join('\n').trimEnd()}\n`
  }
  if (plan.status === 'plan') {
    out.push(
      `Nothing has been written. \`pnpm kit:upgrade --to ${plan.to} --apply\` writes ${plan.writes.length} file${plan.writes.length === 1 ? '' : 's'}, then runs the commands at the end.`,
      ''
    )
  }
  if (run) {
    out.push(`## Where it got to`, '', run.summary, '')
    if (run.resume) out.push('To finish:', '', '```', run.resume, '```', '')
    out.push(
      'To undo everything it wrote (the tree was clean when it began):',
      '',
      '```',
      UNDO,
      '```',
      ''
    )
    if (run.installed) {
      out.push('then `pnpm install`, to put `node_modules` back as the lockfile has it.', '')
    }
    if (run.testDatabase) out.push(run.testDatabase, '')
  }
  const section = (heading, lines, intro = null) => {
    if (lines.length === 0) return
    out.push(`## ${heading}`, '')
    if (intro) out.push(intro, '')
    out.push(...lines, '')
  }
  const p = plan.packages
  const items = plan.items ?? []
  if (plan.status !== 'refused') {
    out.push(
      `${items.length} item${items.length === 1 ? '' : 's'} ${plan.status === 'plan' ? 'will be' : 'are'} left (\`report.json\` \`items\`, in this order: exemptions moved to kit-checks.ts, held package files, plugins, the edited packages' tests to run, then scaffold diffs). The gate has not run: the upgrade is done when every item is settled, every held file has a reason written for this release (\`pnpm kit:upgrade --held <path> --reason "<why>"\`, with \`--resolved\` once its release's lines are in), and \`pnpm gate\` passes.`,
      ''
    )
  }
  // A held file merged from a base older than the release the app was on: if a person resolved it
  // by hand against a later release, the merge re-offers what the app already took.
  const staleBase = h =>
    h.heldSince && plan.from && compareVersions(h.heldSince, plan.from) < 0
      ? `. Its base ${h.heldSince} is older than ${plan.from}, the release this app was on: if the file was resolved by hand against a later release, these conflicts may be spurious (changes the app already took, offered again, and a block placed twice): record the release with \`pnpm kit:upgrade --held ${h.path} --resolved <release> --reason "<why>"\` and plan again`
      : ''
  const staleReason = h =>
    h.reason
      ? `. Its reason was written ${h.reasonAt ? `at ${h.reasonAt}, before this upgrade` : `before ${plan.to ?? 'this upgrade'} (the record has no reasonAt)`} ("${h.reason}"): once settled, write it again with \`pnpm kit:upgrade --held ${h.path} --reason "<why>"\``
      : ''
  // First: a moved test's exemptions, carried into kit-checks.ts or left for a person: the kit
  // check that reads them fails until they are there.
  const kc = plan.kitChecks ?? { moved: [], byHand: [] }
  section(
    'Exemptions moved to kit-checks.ts',
    [
      ...list(
        kc.moved,
        m => `${code(m.from)} → ${code(m.to)} ${code(m.key)}: ${m.entries.map(code).join(', ')}`
      ),
      ...list(kc.byHand, m => `${code(m.from)} → ${code(m.key)} **by hand**: ${m.why}`),
    ],
    "A test the app edited, which the release moved into a kit check, declared exemptions of the app's own. The kit check reads them from `apps/web/src/kit-checks.ts` and fails until they are there: the upgrade wrote the ones it could read (each group marked `// carried from <file>`), and lists the rest to move by hand. Read each, then delete the kept copy once its other cases are moved."
  )
  // Then: the package files the app keeps against a conflict, and those held before.
  const heldBefore = Object.entries(plan.held ?? {}).filter(
    ([rel]) => !(p.held ?? []).some(h => h.path === rel)
  )
  section(
    'Held package files (conflicts)',
    [
      ...list(
        p.held ?? [],
        h =>
          `${code(h.path)}: ${h.why}, merged from ${h.base}${h.heldSince ? ` (held since ${h.heldSince})` : ''}; ${h.conflict ? `the merge with its conflict markers is ${at(h.conflict)}, ` : ''}the kit's diff ${at(h.diff)}${staleBase(h)}${staleReason(h)}`
      ),
      ...list(heldBefore, ([rel, r]) => {
        const missing = (p.heldBaseMissing ?? []).find(m => m.path === rel)
        return missing
          ? `${code(rel)}: held since ${r.base}, which cannot be read (${missing.error}), so it was NOT merged and its record stays at ${r.base}; make ${r.base} readable (fetch its tag, or pass \`--repo\` a clone that has it) and upgrade again, or merge it by hand`
          : `${code(rel)}: held since ${r.base}${r.reason ? ` (${r.reason})` : ''}`
      }),
    ],
    "The app's file is kept as it is and recorded in `.rocketflare.lock.json` `held` with the release it was merged from, so the next upgrade offers every change it missed. Resolve each by hand (take the release's lines into the app's file, keeping the app's own), then record it: `pnpm kit:upgrade --held <path> --resolved --reason \"<what the app keeps and why>\"`, so the next upgrade merges from this release. Or keep the app's version: `pnpm kit:upgrade --held <path> --reason \"<why>\"`. The lock is never edited by hand."
  )
  // These run on their own once written, so they are read before the rest.
  section(RUNS_CODE_HEADING, runsCodeLines(plan.runsCode ?? [], at), RUNS_CODE_INTRO)
  section(PLUGINS_HEADING, pluginLines(plan), PLUGINS_INTRO)
  section(
    'Kit packages',
    [
      ...list(
        p.swapped,
        s =>
          `${s.id}: ${s.changed} file${s.changed === 1 ? '' : 's'} changed, ${s.removed} removed${s.merged ? `; ${s.merged} merged with the app's edits` : ''}${s.held ? `; ${s.held} held` : ''}`
      ),
      ...list(p.added, s => `${s.id}: new in ${plan.to} (${s.files} files)`),
      ...list(
        p.removed,
        s =>
          `${s.id}: removed by ${plan.to}${s.kept ? ` (${s.kept} file${s.kept === 1 ? '' : 's'} the app changed kept)` : ''}`
      ),
      ...list(p.merged ?? [], m => `${code(m.path)}: merged with the app's edits`),
      ...list(
        p.keptRemovedByKit ?? [],
        f =>
          `${code(f.path)}: the release removes it and the app changed it, so it was kept; the kit's last change is ${at(f.diff)}`
      ),
      ...list(
        p.deletedByApp ?? [],
        f => `${code(f.path)}: the app deleted it; the kit's change is ${at(f.diff)}`
      ),
      ...list(
        p.appFileThere ?? [],
        f =>
          `${code(f.path)}: new in the release, and the app has its own file there (kept); the release's is ${at(f.kit)}`
      ),
      ...list(p.warnings ?? [], w => `${w.id}: ${w.warning}`),
      ...list(
        lineCountGroups(p.lineCountOnly ?? []),
        ([why, paths]) =>
          `checked by line count only (${why}): ${paths.map(code).join(', ')}. A name placed twice at the top level was looked for, but not one repeated inside an object, type or class; read the merge, or let the typecheck find it`
      ),
    ],
    "A file the app had not changed is the release's; one it changed was merged three ways with the release's change."
  )
  section(
    "Edited packages' tests to run",
    list(
      items.filter(i => i.kind === 'package-tests'),
      i => `${code(i.package)}: ${code(i.command)}`
    ),
    "The release was merged into the app's edits to these packages. An app's gate never runs a kit package's own tests, so run each package's here, over this app: a failure is not a gate failure but an item to judge with the person, the edit's intended change (then pin it in the app's own tests) or a bug in the edit or the merge."
  )
  const s = plan.scaffold
  section(
    'Scaffold files replaced',
    list(s.replaced, f => code(f.path)),
    "Untouched since birth or the last upgrade: the release's file, in this app's names."
  )
  section(
    'Scaffold files added',
    list(s.added, f => code(f.path))
  )
  section(
    'Scaffold files removed',
    list(s.removed, f => `${code(f.path)}${f.why ? `: ${f.why}` : ''}`),
    'The release no longer ships them, and the app had not changed them.'
  )
  section(
    'Porting-note steps the upgrade made',
    list(s.patched ?? [], f => `${code(f.path)}: ${f.what} (${f.version})`),
    "Files the upgrade otherwise leaves to the app, edited where the lines a release's step names were still the kit's. Read the change in `git diff`."
  )
  section(
    'Scaffold files the app changed (left alone)',
    list(
      s.changedByApp,
      f => `${code(f.path)}: the kit's change is ${at(f.diff)}${f.why ? ` (${f.why})` : ''}`
    ),
    'Read each diff and carry over what applies. No file was merged.'
  )
  section(
    "Scaffold files that are the app's own since birth (left alone)",
    list(
      s.ownSinceBirth,
      f => `${code(f.path)}: the kit's change is ${at(f.diff)}${f.why ? ` (${f.why})` : ''}`
    ),
    "The rename wrote these for this app (or the app's formatter gives them another form), so they were never the kit's bytes."
  )
  section(
    'Scaffold files the app deleted (skipped)',
    list(s.deletedByApp, f => `${code(f.path)}: the kit's change is ${at(f.diff)}`)
  )
  section(
    'Files the release removed that the app changed (kept)',
    list(
      s.keptRemovedByKit,
      f => `${code(f.path)}: the kit's last change is ${at(f.diff)}${f.why ? `. ${f.why}` : ''}`
    )
  )
  section(
    'New files where the app has its own (kept)',
    list(s.appFileThere, f => `${code(f.path)}: the release's file is ${at(f.kit)}`)
  )
  section(
    'New files skipped: they belong to a part the app removed, or to an example',
    list(s.skippedSurface, f => `${code(f.path)} (${f.surface})`),
    'An example reaches a fresh copy only: take one by hand from the release tree, `.upgrade/<version>/tree/`.'
  )
  section('.rocketflare.json', [
    ...list(plan.manifestKeys.updated, k => `${code(k)}: the release's value`),
    ...list(
      plan.manifestKeys.kept,
      k => `${code(k)}: the app changed it, so it was kept; the release changed it too`
    ),
  ])
  section('Regenerated files', [
    ...list(plan.regenerated, r => `${code(r.path)}: ${r.by}`),
    ...list(
      plan.commands.filter(c => c.regenerates),
      c => `${c.regenerates.map(code).join(', ')}: by ${code([c.cmd, ...c.args].join(' '))}`
    ),
  ])
  const d = plan.dependencies
  section(
    'Dependencies',
    [
      ...list(
        d.packages,
        x => `${x.package}: ${x.name} ${x.from ?? '(none)'} → ${x.to ?? '(removed)'}`
      ),
      ...list(d.packageJson, x =>
        x.add
          ? `${code(x.file)}: the release adds a dependency on ${x.name} (${x.spec}); add it`
          : `${code(x.file)}: the release drops ${x.name}; remove it`
      ),
    ],
    'The packages declare ranges, so `pnpm install` may resolve versions other than the ones the release was tested with; `pnpm kit:verify` names any that differ.'
  )
  section(
    'Database',
    [
      ...list(plan.database.migrations, m => `${m.version}: ${m.migration}`),
      ...list(plan.database.supplements, x => `supplement changed: ${code(x.path)}`),
      ...list(plan.database.warnings, w => w),
      ...list(plan.database.generated ?? [], g => `generated: ${code(g.path)}`),
      ...list(
        plan.database.destructive ?? [],
        d => `**destructive**, ${code(`${d.path}:${d.line}`)}: ${d.kind}: ${d.why}`
      ),
      ...list(
        plan.database.review ?? [],
        d => `**to read**, ${code(`${d.path}:${d.line}`)}: ${d.kind}: ${d.why}`
      ),
      ...list(plan.database.prompts ?? [], q => `**not generated**: ${q}`),
    ],
    'The upgrade writes a migration with `drizzle-kit generate` when a table changed, with no terminal (a question it would ask is listed here instead), and reads it for statements that are not plainly additive; it never connects to a database. Read the new SQL, then `pnpm db:generate --check` (a scratch database) and `pnpm db:migrate`.'
  )
  section(
    'Export changes',
    list(plan.exportChanges, e =>
      [
        `${e.package}:`,
        e.added.length ? `added ${e.added.map(code).join(', ')}` : null,
        e.removed.length ? `removed ${e.removed.map(code).join(', ')}` : null,
        e.changed.length ? `changed ${e.changed.map(code).join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' ')
    )
  )
  if (plan.notes.length) {
    out.push('## What a person must do (porting notes)', '')
    for (const n of plan.notes) {
      out.push(
        `### ${n.version}${n.breaking ? ' (breaking)' : ''}`,
        '',
        `From ${code(n.path)} in the release.`,
        ''
      )
      out.push(...howToApplyLines(n))
      if (n.conflicts) out.push('Conflicts to expect:', '', n.conflicts, '')
    }
  }
  if (plan.commands.length) {
    out.push('## Commands', '')
    for (const c of plan.commands) {
      const state = run?.commands?.find(r => r.id === c.id)?.status
      out.push(`- ${code([c.cmd, ...c.args].join(' '))}: ${c.why}${state ? ` (${state})` : ''}`)
    }
    out.push('')
  }
  return `${out.join('\n').trimEnd()}\n`
}

/**
 * Write the report and the diffs it names under `workDir` (which is under `.upgrade/`). Returns the
 * two report paths. A diff path is checked like any other path from a release.
 */
export function writeReport(workDir, plan, { run = null, rootRel = '.upgrade' } = {}) {
  mkdirSync(workDir, { recursive: true })
  for (const d of plan.diffs) {
    const problem = repoPathProblem(d.path)
    if (problem) throw new Error(`refusing to write the diff ${d.path}: it ${problem}`)
    const abs = path.join(workDir, d.path)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, d.bytes ?? Buffer.from(d.text, 'latin1'))
  }
  const md = path.join(workDir, 'report.md')
  const json = path.join(workDir, 'report.json')
  writeFileSync(md, reportMarkdown(plan, { diffDir: rootRel, run }))
  writeFileSync(json, formatJson(reportJson(plan, run ? { run } : {})))
  return { md, json }
}
