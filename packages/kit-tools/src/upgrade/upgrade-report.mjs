/**
 * The upgrade's report: `.upgrade/<version>/report.md` for a person and `report.json` for an agent,
 * both from one plan (`./upgrade-plan.mjs`). One section per class of change, each listing exactly
 * the files it names; a class with nothing in it is left out of the Markdown and kept, empty, in
 * the JSON. The JSON's shape is fixed in 1.0.0 (`format: 1`): a field may be added, never renamed
 * or given another meaning. Its `items` is the contract with the agent applying the upgrade: what
 * is left, each with a kind, its files and the diff or conflict, package conflicts first, then
 * plugins, then scaffold diffs (`planItems` in `./upgrade-plan.mjs`).
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DATA_STEPS } from '../database/data-steps.mjs'
import { COMMIT_OLDER_SNAPSHOTS, RESTORE_MIGRATIONS } from '../database/rolling-snapshot.mjs'
import { formatJson } from '../repository/json-format.mjs'
import { repoPathProblem } from '../repository/repo-paths.mjs'
import { fetchedPath } from './release-tree.mjs'
import { reviewSizeLines } from './review-size.mjs'

/** Undo for an upgrade that wrote files: git alone, since the tree was clean when it began. */
export const UNDO = 'git checkout -- . && git clean -fd'

/** What authenticates a release, said once in every report. */
export const AUTHENTICATION =
  "The release was checked against its own release.json: every kit package's files present, none extra, each hashing as listed. That proves the download is whole; it does not prove who published it, because kit releases are not signed (signing is planned with the long-term-support versions). Compare the commit above with the release's published commit if that matters here."

/**
 * The report as JSON: the plan less the bytes it would write. The held records' fields (`held`,
 * `packages.held`, `packages.heldBaseMissing`) are kept, always empty, for readers of format 1:
 * nothing is held now (a conflict is `packages.conflicts` and an item).
 */
export function reportJson(plan, extra = {}) {
  const { writes, diffs, ...rest } = plan
  return {
    ...rest,
    packages: { held: [], heldBaseMissing: [], ...rest.packages },
    held: {},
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

/** One surface's change, as the report's `.rocketflare.json` section lists it. */
function surfaceLine(c) {
  const key = code(`surfaces.${c.id}`)
  if (c.change === 'added') return `${key}: added, the release's`
  if (c.change === 'removed') return `${key}: removed, as the release does`
  const shown = v => (typeof v === 'string' ? v : JSON.stringify(v))
  return `${key}: ${c.fields.map(f => (f.from !== null && f.to !== null && typeof f.from !== 'object' && typeof f.to !== 'object' ? `${f.field} ${shown(f.from)} → ${shown(f.to)}` : `${f.field} the release's`)).join(', ')}`
}

/** A step done by its done test: what the upgrade did to the file that holds its change. */
const PRESENT_HOW = Object.freeze({
  merged: 'in place after the merge',
  replaced: "done by the upgrade: it replaced the file with the release's",
  added: "done by the upgrade: it added the release's file",
  edited: "done by the upgrade: it made the step's edit",
  kept: "already in the app's file",
})

/** Where a left-alone file sits, in the words of the report's scaffold sections. */
const LEFT_ALONE = Object.freeze({
  suggestions: "the app changed it, and the kit's change did not merge cleanly",
  changedByApp: 'the app changed it',
  ownSinceBirth: "it is the app's own since birth",
  keptRemovedByKit: 'the release removes it, and the app changed it',
  appFileThere: 'new in the release, and the app has its own file there',
})

/** The heading of the section listing the files that run code, in the report and the plan's output. */
export const RUNS_CODE_HEADING = 'Files that run code'
export const RUNS_CODE_INTRO =
  "These files run on their own trigger, not through the app's imports. One replaced or added runs the release's content the next time its trigger fires, one merged runs the merge of the app's file and the kit's change; one left alone keeps the app's, and the kit's change is in its diff. Read each before `--apply`."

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
            : e.change === 'taken'
              ? "taken from the kit for a porting note's step (the app's version saved)"
              : e.change === 'merged'
                ? `merged with the app's edits (the merge runs from now on); the kit's change is ${e.diff ? at(e.diff) : 'not written'}`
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

/** The heading of the package conflicts, and what they mean. */
export const CONFLICTS_HEADING = 'Conflicts (resolve before the gate)'
export const CONFLICTS_INTRO =
  "Both the app and the release changed these package files. Nothing records them, as in a git merge: each is resolved now. A text conflict is written into the file with its markers (`<<<<<<< this app` … `>>>>>>> release <target>`): resolve each, keeping the app's lines and taking the release's; `kit:verify`, the gate's first step, fails while a marker is left. A file that could not be written so (not text, a link, a folder, or a clean merge that places a name twice or does not parse) keeps the app's version, with the kit's side beside this report: take what you want of it now, since the next upgrade merges from this release and does not offer the change again."

/** The heading of the records an older release kept, which this upgrade retires. */
export const RETIRED_HEADING = 'Retired records'

/** The lines of "Retired records": the lock deleted, the files it held, its plugin rows. */
export function retiredLines(plan) {
  const r = plan.retired
  if (!r?.lock) return []
  const out = [
    `- ${code('.rocketflare.lock.json')}: deleted. Nothing records the app's state now: an upgrade compares the app with the release it is on (\`kit.version\`).`,
  ]
  for (const h of r.held ?? []) {
    out.push(
      `- ${code(h.path)}: held at ${h.base}; ${
        h.taken
          ? "taken from the kit for a porting note's step"
          : !h.kit
            ? "not a kit package file: its record goes, and the plugin's next upgrade merges from the release installed now"
            : h.base === plan.from
              ? `merged from ${h.base}, the release this app was on`
              : `merged from ${h.base}, so every change it missed since is offered`
      }`
    )
  }
  for (const x of r.plugins ?? []) {
    out.push(
      `- plugin row ${code(x.id)}${x.version ? ` ${x.version}` : ''}: ${
        x.state === 'matches'
          ? 'dropped; its release.json is as recorded'
          : x.state === 'manifest-differs'
            ? 'dropped; its release.json no longer hashes as recorded (a warning under Kit packages)'
            : 'dropped; the plugin is not installed'
      }`
    )
  }
  return out
}

/** The heading of the plugins section, in the report and the plan's output. */
export const PLUGINS_HEADING = 'Installed plugins'
export const PLUGINS_INTRO =
  "A kit upgrade never writes a plugin package. Each installed plugin is checked against the release's kit members: one that uses a member the release removed or broke is an item to settle (upgrade the plugin, fix it, or remove it); the gate's typecheck shows where."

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

/** The heading of the files a porting note said to take whole, and what it means. */
export const TAKE_KIT_HEADING = "Files taken from the kit (a porting note's resolution)"
export const TAKE_KIT_INTRO =
  "A porting note's step said to take the kit's file whole where the app had edited it (`resolve: take-kit`): the release's file was written instead of a merge, and the app's version saved under `released-edits/` beside this report. The step's text, an item, says what to carry back."
/** The heading of the steps a porting note marks for information only (`info`). */
export const NEW_IN_RELEASE_HEADING = 'New in this release'

/** The heading of the diff's size, in the report and the command's output. */
export const REVIEW_SIZE_HEADING = 'Size of the diff'

/** One line counting what the porting notes' steps came to. */
export function portingCountLine(c) {
  return `Porting-note steps: ${c.items} item${c.items === 1 ? '' : 's'}, ${c.done} done by the upgrade, ${c.none} asking nothing, ${c.notApplicable} not applicable (condition false for this app), ${c.info} new in this release.`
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
export function howToApplyLines(note, at = note.path) {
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
      `Done by this upgrade: ${done.length === 1 ? 'this step' : `these ${done.length} steps`}. Each names only files the upgrade replaced or added whole, so the release's version, which carries the change, is in place, or the upgrade made the step's edit itself where the app's lines were still the kit's (listed under "Porting-note steps the upgrade made"), or the step's change is in the files the upgrade leaves, marked with what put it there: "in place after the merge" (a clean merge carried it into the app's edited file), "done by the upgrade" (the upgrade replaced or added the release's file, or made the step's edit), or "already in the app's file" (a file the upgrade did not write held it).`,
      '',
      ...done.flatMap(s => {
        const [first, ...rest] = s.text.split('\n')
        const how =
          s.by === 'present'
            ? ` (${PRESENT_HOW[s.how] ?? 'in place after the upgrade'})`
            : s.by === 'generated'
              ? ' (done by the upgrade: the migration it generated holds these tables)'
              : s.by === 'data-step'
                ? ' (done by the upgrade: the statements are at the end of the migration it generated)'
                : ''
        return [`- ${first}${how}`, ...rest]
      }),
      ''
    )
  }
  if (none.length) {
    out.push(
      `Left out: ${none.length} step${none.length === 1 ? '' : 's'} asking for nothing, or only to take what this upgrade took (${code(at)} has them all).`,
      ''
    )
  }
  const na = note.steps.filter(s => s.state === 'not-applicable')
  if (na.length) {
    out.push(
      `Not applicable: ${na.length} step${na.length === 1 ? '' : 's'} whose condition is false for this app: ${na.map(s => code(s.applies)).join(', ')}.`,
      ''
    )
  }
  return out
}

/** The report as Markdown. `diffDir` is where the diffs it names were written, relative to root. */
/**
 * The "Export changes" lines. A package the app edited may already define a name the release adds,
 * so there its additions are named; elsewhere an addition asks nothing of the app and is counted
 * (the release's ledger names each). A removed or changed export is always named.
 */
export function exportChangeLines(plan) {
  const editedPackages = new Set(
    ['merged', 'conflicts', 'appFileThere', 'deletedByApp'].flatMap(k =>
      (plan.packages?.[k] ?? []).map(x => x.id)
    )
  )
  return list(plan.exportChanges ?? [], e =>
    [
      `${e.package}:`,
      e.added.length
        ? editedPackages.has(e.package)
          ? `added (this app edited the package: check for a name it already uses) ${e.added.map(code).join(', ')}`
          : `${e.added.length} added`
        : null,
      e.removed.length ? `removed ${e.removed.map(code).join(', ')}` : null,
      e.changed.length ? `changed ${e.changed.map(code).join(', ')}` : null,
    ]
      .filter(Boolean)
      .join(' ')
  )
}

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
  if (plan.skill) {
    out.push(
      `**First read release ${plan.to}'s own \`/rf-upgrade\` skill, ${code(plan.skill)}, not the one installed in this app: a release may change this report's item kinds.**`,
      ''
    )
  }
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
    else if (run.afterConflicts) {
      out.push(
        'Once every conflict marker is resolved, run:',
        '',
        '```',
        run.afterConflicts,
        '```',
        ''
      )
    }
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
      `${items.length} item${items.length === 1 ? '' : 's'} ${plan.status === 'plan' ? 'will be' : 'are'} left (\`report.json\` \`items\`, in this order: exemptions moved to kit-checks.ts, package conflicts, plugins, the edited packages' tests to run, then scaffold suggestions and diffs). The gate has not run: the upgrade is done when every item is settled, every conflict marker is resolved, and \`pnpm gate\` passes.`,
      ''
    )
  }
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
  // Then: the package files whose merge conflicted.
  const conflicts = p.conflicts ?? []
  section(
    CONFLICTS_HEADING,
    [
      ...list(
        conflicts.filter(c => c.kind === 'conflict'),
        c =>
          `${code(c.path)}: ${c.why}, merged from ${c.base}; written with its conflict markers. The kit's diff: ${at(c.diff)}`
      ),
      ...list(
        conflicts.filter(c => c.kind === 'conflict-kept'),
        c =>
          `${code(c.path)}: ${c.why}, merged from ${c.base}; **the app's file was kept, and the kit's change is not offered again after this upgrade**. The kit's diff: ${at(c.diff)}${c.conflict ? `; the merge: ${at(c.conflict)}` : ''}${c.kit ? `; the release's file: ${at(c.kit)}` : ''}`
      ),
    ],
    CONFLICTS_INTRO
  )
  section(
    RETIRED_HEADING,
    retiredLines(plan),
    'This release keeps no lock: the upgrade from a release that did reads it once and deletes it.'
  )
  // Files a porting note's step said to take whole: the app's edit is not in them any more.
  section(
    TAKE_KIT_HEADING,
    list(
      plan.takeKit ?? [],
      t =>
        `${code(t.path)}: the kit's file ${t.change === 'deleted' ? 'deleted (the release removes it)' : 'written'} (${t.version} porting note)${t.saved ? `; the app's version ${plan.status === 'plan' ? 'will be' : 'is'} saved to ${at(t.saved)}` : ''}`
    ),
    TAKE_KIT_INTRO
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
          `${s.id}: ${s.changed} file${s.changed === 1 ? '' : 's'} changed, ${s.removed} removed${s.merged ? `; ${s.merged} merged with the app's edits` : ''}${s.conflicts ? `; ${s.conflicts} in conflict` : ''}`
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
    "Scaffold files merged with the app's edits",
    list(
      s.merged ?? [],
      f =>
        `${code(f.path)}: the kit's change is ${at(f.diff)}${f.byKey ? ' (merged by key: the lines did not merge)' : ''}${f.lineCountOnly ? ` (checked for a name placed twice by line count only: ${f.lineCountOnly})` : ''}`
    ),
    "The app had changed these; the kit's change merged cleanly into the app's file (base release, the app's file, the target, all in this app's names) and was written. A `package.json` whose lines did not merge is merged by key: each key the kit changed and the app did not takes the release's value, the app's key order and layout kept; a key both changed is a suggestion below. Read each in `git diff`: the app's lines are kept as the app wrote them, and Biome was not run over them."
  )
  section(
    "Scaffold suggestions: the app's file kept",
    list(
      s.suggestions ?? [],
      f =>
        `${code(f.path)}: ${f.why}; the kit's change is ${at(f.diff)}${f.conflict ? `, ${f.keys ? "each key's two values with markers" : 'the merge with its markers'} ${at(f.conflict)}` : ''}`
    ),
    "The app had changed these and the kit's change did not merge cleanly into them, or could not be merged (a link, a folder, a file the merge would break): the app's file is as it was, never with markers. A `package.json` merged by key is listed here for the keys both changed only: the rest of the kit's change was written, and the app's value of each such key kept. Carry over what applies by hand. Nothing records them: the next upgrade merges from this release and does not offer the change again."
  )
  section(
    'Scaffold files the app changed (left alone)',
    list(
      s.changedByApp ?? [],
      f => `${code(f.path)}: the kit's change is ${at(f.diff)}${f.why ? ` (${f.why})` : ''}`
    ),
    'Read each diff and carry over what applies.'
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
      s.keptRemovedByKit.filter(f => !f.example),
      f => `${code(f.path)}: the kit's last change is ${at(f.diff)}${f.why ? `. ${f.why}` : ''}`
    )
  )
  section(
    'Examples the release no longer ships (kept)',
    list(
      s.keptRemovedByKit.filter(f => f.example),
      f => `${code(f.path)}: ${f.why}`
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
    ...plan.manifestKeys.updated.flatMap(k =>
      k === 'surfaces' && plan.manifestKeys.surfaces?.length
        ? list(plan.manifestKeys.surfaces, surfaceLine)
        : list([k], () => `${code(k)}: the release's value`)
    ),
    ...list(
      plan.manifestKeys.kept,
      k => `${code(k)}: the app changed it, so it was kept; the release changed it too`
    ),
    ...list(
      plan.manifestKeys.moved ?? [],
      k =>
        `${code(k)}: removed, now in ${code('packages/kit-tools/kit.json')} with the kit's other lists`
    ),
    ...list(
      plan.manifestKeys.edited ?? [],
      e =>
        `${code(e.key)}: the app had changed it, and it is now in ${code('packages/kit-tools/kit.json')}: re-make it there or drop it (an item)`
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
      ...list(
        plan.database.generated ?? [],
        g =>
          `generated: ${code(g.path)}${g.foreignKeysMoved?.length ? ` (${g.foreignKeysMoved.length} foreign key${g.foreignKeysMoved.length === 1 ? '' : 's'} moved after the unique index ${g.foreignKeysMoved.length === 1 ? 'it references' : 'they reference'}, which drizzle-kit wrote later)` : ''}${
            g.dataSteps?.length
              ? `. The kit's data steps are at its end: ${DATA_STEPS.filter(s =>
                  g.dataSteps.includes(s.id)
                )
                  .map(s => s.what)
                  .join('; ')}`
              : ''
          }`
      ),
      ...(plan.database.snapshotsRemoved
        ? [
            `- deleted: ${plan.database.snapshotsRemoved} older drizzle snapshot${plan.database.snapshotsRemoved === 1 ? '' : 's'} in ${code('apps/web/migrations/meta/')}. drizzle-kit reads only the newest and no database reads any: ${plan.database.snapshotsRemoved > 1 ? `commit them by themselves, before any \`git add\`, so the upgrade's own commit can be read: ${code(COMMIT_OLDER_SNAPSHOTS)}. It leaves the last for the upgrade's commit, where git shows the new one as its rename` : 'commit the deletion with the migration'}. To generate it again, never delete its files by hand: ${code(RESTORE_MIGRATIONS)}, then ${code('pnpm db:generate')}`,
          ]
        : []),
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
  section('Export changes', exportChangeLines(plan))
  if (plan.notes.length) {
    out.push('## What a person must do (porting notes)', '')
    if (plan.porting) out.push(portingCountLine(plan.porting), '')
    for (const w of plan.porting?.warnings ?? []) out.push(`- warning: ${w.warning}`)
    if (plan.porting?.warnings?.length) out.push('')
    for (const n of plan.notes) {
      out.push(
        `### ${n.version}${n.breaking ? ' (breaking)' : ''}`,
        '',
        `From ${code(fetchedPath(plan.to, n.path))}.`,
        ''
      )
      out.push(...howToApplyLines(n, fetchedPath(plan.to, n.path)))
      if (n.conflicts) out.push('Conflicts to expect:', '', n.conflicts, '')
    }
  }
  section(
    NEW_IN_RELEASE_HEADING,
    (plan.porting?.newInRelease ?? []).map(x => {
      const [first, ...rest] = x.text.split('\n')
      return [`- ${x.version}: ${first}`, ...rest].join('\n')
    }),
    'Steps a porting note marks for information: nothing to do, listed once here and not as items.'
  )
  section(
    REVIEW_SIZE_HEADING,
    reviewSizeLines(plan.reviewSize),
    'The whole upgrade as git counts it, before any item is settled.'
  )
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
