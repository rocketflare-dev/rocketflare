/**
 * `replant next <worktree>`: the loop's one question, "what do I do now?". It prints exactly one
 * item, with everything needed for that item and nothing else, and marks it `doing`.
 *
 * - A deterministic step not run yet comes first (`carry`, `guidance`, `tests`, then `rewrite`):
 *   it is printed as the command to run, plan first. The rewriter's writes are reviewed and
 *   committed as the item `phase:rewrite`.
 * - An item already `doing` is shown again, with `git diff` of what is uncommitted (resume).
 * - Uncommitted changes with no item `doing` are refused: every change belongs to an item.
 * - Otherwise the first open item in the loop's order (`next-lib.mjs`, `GROUPS`). Items set aside
 *   (`deferred`) or waiting on the owner (`owner`) are skipped; `--id` takes one back.
 *
 * Each kind prints what it needs: an edit to sealed code, its old diff, its 1.0 file, the
 * ladder with the evidence for each rung; a scaffold edit, its
 * three-way proposal (written beside the state); a test, its three texts; an import, the rewriter's
 * finding; a carry leftover, what the carry could not do. Then the acceptance and the `done`
 * command. Kit repository only.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { autoClose, observeImports } from './auto-close.mjs'
import { scanBehaviour } from './behaviour.mjs'
import { dropClosed } from './closed.mjs'
import { consoleIo, EXIT, git, parseArgs, quote, realish } from './common.mjs'
import { addedLines, knownChanges, knownObsolete } from './known-obsolete.mjs'
import {
  breaksModuleLoad,
  changedPaths,
  currentHome,
  DATABASE_ITEM,
  databaseEarly,
  groupOf,
  linkedItems,
  loadLoop,
  nearestTests,
  obsoleteEvidence,
  orderedOpen,
  pendingPhases,
  RUNGS,
  readDiff,
  runsTests,
  scaffoldProposal,
  seamHints,
} from './next-lib.mjs'
import { placeSkill } from './next-skill.mjs'
import { convertLeftHelp } from './plugins-lib.mjs'
import { publicFormsOf } from './public-forms.mjs'
import { mergeItems, writeState } from './state.mjs'

/** A diff longer than this is named with its hunks' headers, not printed (`--full` prints it). */
export const INLINE_MAX = 60

export const USAGE = `usage: node scripts/replant.mjs next <worktree> [--json] [--full] [--kind <kind|group>] [--id <id> [--reopen]]
       node scripts/replant.mjs next <worktree> --all [--kind <kind|group>] [--json]

The item loop's next step: one item, with what it needs, marked doing. A deterministic step not run
yet comes first. An item already doing is shown again with its uncommitted diff. Before it, the
items the rules decide are closed in one commit and printed (\`auto-close.mjs\`).

  --kind <k>   the first open item of this kind or group (${['phase', 'carry', 'scaffold', 'sealed', 'import', 'test', 'guidance', 'main', 'other', 'database'].join(', ')})
  --id <id>    this item (also one deferred or waiting on the owner: it is taken back)
  --reopen     with --id, a done item taken back for a follow-up fix (uncommitted changes
               included): \`done\` closes it again in a commit of its own, with its trailer
  --all        every open item (of --kind, else grouped by kind) as one line each: its path, what
               it is, the proposed close and where its texts are on disk. Marks nothing doing and
               refuses nothing; decide them, then \`done --batch\`
  --full       inline every diff whole (by default one over ${INLINE_MAX} lines is named, not printed)
  --json       the item (or, with --all, the rows) as JSON

Close it with \`done\`; \`status\` lists every item.`

/**
 * A diff file's lines for the print: whole when short or `full`; else its size, its hunks'
 * headers and where it is, so a judgement item reads it only when needed.
 */
export function diffBlock(file, { full = false, wt = null } = {}) {
  const diff = readDiff(file, full ? 2000 : INLINE_MAX)
  if (!diff.total) return []
  if (full || diff.total <= INLINE_MAX) {
    const out = diff.lines.map(l => `  ${l}`)
    if (diff.total > diff.lines.length)
      out.push(`  … ${diff.total - diff.lines.length} more line(s) in the file`)
    return out
  }
  const hunks = readFileSync(file, 'utf8')
    .split('\n')
    .filter(l => l.startsWith('@@'))
  const shown = hunks.slice(0, 12)
  return [
    `  ${diff.total} lines, not inlined (read the file, or \`next --full\`): ${wt ? path.relative(wt, file) : file}`,
    ...shown.map(h => `  ${h}`),
    ...(hunks.length > shown.length ? [`  … ${hunks.length - shown.length} more hunk(s)`] : []),
  ]
}

/** Run a step's plan in-process and say whether it would write anything. */
async function planHasWrites(step, wt, workbench) {
  if (step === 'plugins') {
    const { plugins } = await import('./plugins.mjs')
    const out = []
    const io = { log: (...l) => out.push(...l), warn: (...l) => out.push(...l) }
    const r = await plugins({ worktree: wt, json: true, sources: [] }, io)
    if (r.exitCode !== EXIT.ok || !r.plan) {
      throw new Error(`\`plugins\` refused: ${out.join(' ').slice(0, 400)}`)
    }
    return r.plan.plugins.some(p => !p.done)
  }
  if (step === 'rewrite') {
    const { planRewrite } = await import('./rewrite.mjs')
    const plan = await planRewrite({ worktree: wt, kitDir: workbench })
    return (
      plan.files.some(f => f.status === 'carry' || f.status === 'rewrite') ||
      (plan.removed ?? []).length > 0
    )
  }
  const mod = await import(step === 'tests' ? './tests-sort.mjs' : './guidance.mjs')
  const out = []
  const code = await mod.main([wt, '--json'], {
    log: (...l) => out.push(...l),
    warn: (...l) => out.push(...l),
  })
  if (code !== EXIT.ok) throw new Error(`\`${step}\` refused: ${out.join(' ').slice(0, 400)}`)
  const plan = JSON.parse(out.join('\n'))
  return plan.writes.some(w => w.action === 'write')
}

/** The command line of a replant command, from the workbench. */
const cmd = (state, ...args) =>
  ['node', path.join(state.workbench, 'scripts/replant.mjs'), ...args].map(quote).join(' ')

/**
 * Where a moved symbol goes. The rewriter names an app path beside the kit file's old one; when
 * the importer is a domain's (`apps/web/src/<domain>/`), the boundary check refuses that, since a
 * domain imports only its own folder, `@/plugins/api` and other domains' `public.ts`: then inside
 * the importer's domain. (Found in the rehearsal: the gate's `units.test.ts` failed on it.)
 */
export function moveHome({ file, moveTo }) {
  const m = /^apps\/web\/src\/([^/]+)\//.exec(file ?? '')
  const HOST = new Set(['api', 'ui', 'db', 'shared', 'plugins', 'units', 'permissions', 'own'])
  const inside = [
    `apps/web/src/${m?.[1]}/`,
    `packages/shared/src/${m?.[1]}/`,
    `apps/cli/src/${m?.[1]}/`,
  ]
  if (!m || HOST.has(m[1]) || inside.some(d => moveTo?.startsWith(d))) return moveTo
  return `apps/web/src/${m[1]}/ (the importer's domain; a domain imports only its own folder, so not ${moveTo}), checked by \`pnpm test config packages/kit-testkit/checks/config/units.test.ts\``
}

/**
 * An item's `source.detail` as one line: a string as it is; a record (the plugins step's
 * `{ left }`, `{ home, inventory }`, `{ rewriteKind, specifier, line }`) as its fields,
 * `key: value; …`, a nested record in braces, empty fields left out.
 */
export function detailText(detail) {
  if (detail === null || detail === undefined) return ''
  if (typeof detail !== 'object') return String(detail)
  if (Array.isArray(detail)) return detail.map(detailText).join(', ')
  return Object.entries(detail)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? `${k}: { ${detailText(v)} }`
        : `${k}: ${detailText(v)}`
    )
    .join('; ')
}

/** A file's text, or null when it is not there. */
const readIfThere = file => (existsSync(file) ? readFileSync(file, 'utf8') : null)

/**
 * The copy's text an item is about, for the known 1.0 changes (`knownChanges`): the lines an edit
 * added, a test item's copy of the test, else its files as they stand in the worktree.
 */
function copyTextOf(state, wt, item) {
  const s = item.source ?? {}
  if (item.kind?.startsWith('edit-'))
    return s.diff && existsSync(s.diff) ? addedLines(readFileSync(s.diff, 'utf8')).join('\n') : null
  if (item.kind?.startsWith('test-')) {
    const dir = path.join(wt, '.upgrade', `replant-${state.release.version}`, 'tests', item.id)
    const copy = existsSync(dir) ? readdirSync(dir).find(f => f.startsWith('copy.')) : null
    if (copy) return readIfThere(path.join(dir, copy))
  }
  if (item.kind === 'phase' || item.kind?.startsWith('guidance-')) return null
  return (item.paths ?? [])
    .map(p => (/\.(?:m?[jt]sx?)$/.test(p) ? readIfThere(path.join(wt, p)) : null))
    .filter(Boolean)
    .join('\n')
}

/** What the agent does with each kind of item the plugins step leaves. */
const PLUGIN_ITEM_HOW = {
  'plugin-edit':
    "Re-make the copy's change on the file named above: a package file is edited directly (`pnpm kit:verify` and `plugin upgrade` treat it as the app's edit, merged by each upgrade; no record); a scaffold file is the app's. An added file goes to the app's own code or is dropped. Read the copy's text with `git show <base>:<path>` (status prints the base). Obsolete when the package release already does it: close with --nothing.",
  'plugin-example-edit':
    "Re-make the copy's change on the reference plugin's 1.x file named above, by the ladder: obsolete, seam, move, then a direct edit to the package file.",
  'plugin-convert':
    'Run the command named above in the worktree, settle what it leaves for the author, and prove it with `pnpm plugin check <id>` and `pnpm typecheck`.',
  'plugin-convert-left':
    '`plugin convert` could not settle this import: point it at a declared plugin entry (`docs/plugin-api.md`; the candidates above, when there are any), an injected context or the plugin’s own module, then `pnpm plugin check <id>`. A self-path: count `../` again from the file’s place in the package, so the path names the same target as before.',
  'plugin-check':
    'Fix what `pnpm plugin check <id>` reports. A typecheck failure is split by file: this item holds the files no other item does (its paths), and the errors in another item’s files are listed on that item. Close it once `pnpm plugin check <id>` no longer reports these files. A fix in a file outside its paths names that file in the decision’s `"files"` (any decision may, not only a seam or a move).',
  'plugin-lint':
    'Run `pnpm exec biome check --write <the package>` in the worktree, fix what it leaves by hand (an unused suppression comment the conversion carried: delete it), until `pnpm exec biome check --error-on-warnings <the package>` passes (the gate’s lint fails on a warning too).',
  'plugin-add':
    'Run the command named above in the worktree, then `pnpm install`; prove it with `pnpm plugin check <id>`.',
  'plugin-unresolved':
    'Settle it as the item says (the clone, or `--own <id>` when the app has diverged), then run `plugins --apply` again: its commit closes this item.',
}

/** What the agent does with each kind of item the behaviour scan (`behaviour.mjs`) leaves. */
const BEHAVIOUR_ITEM_HOW = {
  'behaviour-nav-badge':
    "Read the route the badge names and its response contract. A route answering `{ count }`: add `count: body => <its schema>.parse(body).count` to the source, importing the schema from the unit's own contracts. A route answering the kit's paginated envelope: nothing to change (close with --nothing). Prove it: the unit's nav test, or the page in `pnpm dev` shows the count.",
  'behaviour-nav-root':
    "Move the source's query key under the unit's own root (`<id>:<name>`, an entity its server nudges with `ctx.nudge`), or give the unit's agent runs a `subject` of that type, which the kit nudges at each state change. Prove it: the unit's nav test, and any api test, loads (`createKitUi` no longer throws `NavSourceError`).",
  'behaviour-side-nav':
    "Tell the person what changes on screen (the description), and that the owner chose 1.x's look. A heading repeated over a run of groups: name the `section` on the first group of the run only. A test asserting the 0.x order or class reads 1.x's markup.",
}

/**
 * The plugins step's arguments and advice from the inventory: a `--plugin-source` per plugin the
 * copy installed from a plugin repository (origin `external`), and none when every plugin is the
 * kit's (1.x's package, put there by the plant) or the app's own (converted). Without the
 * inventory, the general advice.
 * @param {{ plugins?: { id: string, origin?: string, source?: { repo?: string | null } | null }[] } | undefined} inventory
 * @returns {{ args: string[], lines: string[] }}
 */
export function pluginsStepGuide(inventory) {
  const after = [
    'The kit’s plugins are 1.x’s packages, which the plant put there; the app’s own plugins are',
    'converted (`plugin convert`).',
  ]
  if (!Array.isArray(inventory?.plugins)) {
    return {
      args: ['--plugin-source', '<clone>'],
      lines: [
        'Give `--plugin-source <clone>` once per plugin installed from a repository: the same clones',
        "`inventory` took (each clone's origin is the plugin's repository URL). Without a clone a",
        'published plugin is not carried.',
        ...after,
      ],
    }
  }
  const published = inventory.plugins.filter(p => p.origin === 'external')
  if (!published.length) {
    return {
      args: [],
      lines: [
        'No plugin here was installed from a plugin repository, so no `--plugin-source` is needed.',
        ...after,
      ],
    }
  }
  return {
    args: published.flatMap(p => [
      '--plugin-source',
      `<clone of ${p.source?.repo ?? `${p.id}'s repository`}>`,
    ]),
    lines: [
      `Published plugins (${published.map(p => p.id).join(', ')}): give \`--plugin-source\` for each, the same`,
      "clones `inventory` took (each clone's origin is the plugin's repository URL). A published plugin",
      'becomes its package release for this kit (`plugin add` from the clone), the copy’s edits to it',
      'items re-made on the package; without a clone it is not carried.',
      ...after,
      'Read the plan’s divergence line for each published plugin the app edited: when it has clearly',
      'diverged (most of it rewritten), carry it as the app’s own with `--own <id>`, and say why to',
      'the person. The choice is recorded per plugin.',
    ],
  }
}

/** The lines for one item. */
async function render(state, wt, item, ctx) {
  const L = []
  const wb = state.workbench
  const done = rest => `${cmd(state, 'done', wt, item.id)} ${rest}`
  const s = item.source ?? {}
  const group = groupOf(item)
  const head = `${item.id}  (${item.kind}; ${group}; ${ctx.open} open item(s) left)`
  L.push(item.state === 'doing' && ctx.resumed ? `Resume: ${head}` : `Next: ${head}`)

  if (item.kind === 'phase') {
    const step = s.step
    L.push(`  ${s.why}.`)
    if (step === 'rewrite' && s.applied) {
      L.push(
        '',
        'Read its changes (`git status`, `git diff`): the own files rewritten, moved and their old paths removed.',
        'Do not fix what it could not settle here: each finding is an item of its own, after this one.',
        'Then commit them as this item:',
        `  ${done('--note "the own code\'s imports rewritten"')}`
      )
    } else {
      const guide = step === 'plugins' ? pluginsStepGuide(ctx.inventory?.report) : null
      const src = guide?.args ?? []
      L.push(
        '',
        'Run it as a plan, show the person what it will write, then apply it:',
        `  ${cmd(state, step, wt, ...src)}`,
        `  ${cmd(state, step, wt, ...src, '--apply')}`,
        ...(guide?.lines ?? []),
        `Then \`next\` again.${step === 'rewrite' ? ' Its writes are left uncommitted for review: `next` shows them as the item phase:rewrite.' : ''}`
      )
    }
    return L
  }

  if (item.paths?.length) L.push(`  paths: ${[...new Set(item.paths)].join(', ')}`)
  if (s.description) L.push(`  ${s.description}`)
  if (s.detail) L.push(`  detail: ${detailText(s.detail)}`)
  if (item.reason) L.push(`  ${item.reason}`)
  for (const c of knownChanges(copyTextOf(state, wt, item))) L.push(`  1.x changed: ${c.note}`)
  if (s.typecheck && typeof s.typecheck === 'object') {
    L.push("  the package's typecheck errors in this item's files (`pnpm plugin check <id>`):")
    for (const [file, errors] of Object.entries(s.typecheck))
      for (const e of [].concat(errors)) L.push(`    ${file}:${e}`)
  }

  if (item.kind === 'edit-sealed' || item.kind === 'edit-gone' || item.kind === 'edit-scaffold') {
    const home = s.home
    if (home?.path) {
      const kc = home.kitChange
      L.push(
        `  1.x home: ${home.path} (${home.kind}${home.package ? `, ${home.package} ${home.module} ${home.tier}` : ''})${kc ? `; the kit changed it +${kc.added}/-${kc.removed} between the pin and 1.x` : ''}`
      )
      if (home.example) {
        L.push(
          `  an example the app keeps: the examples phase added this file from ${home.example.from} as the app's own; re-make the edit on that copy`
        )
      }
    } else L.push('  1.x home: none (1.x retired this file)')
    if (s.recorded) {
      L.push(
        `  recorded in the copy's localEdits (${s.recorded.kind ?? 'no kind'}): ${s.recorded.reason ?? 'no reason recorded'}`
      )
    }
    L.push(
      '',
      `The copy's change against the kit at the pin (both sides in the copy's names and formatted; ${s.diff ?? 'no diff'}):`,
      ...diffBlock(s.diff, { full: ctx.full })
    )
  }

  if (item.kind === 'edit-scaffold') {
    const p = await scaffoldProposal(state, item, ctx.inventory)
    if (p) {
      mkdirSync(path.dirname(p.file), { recursive: true })
      writeFileSync(p.file, p.text)
      L.push(
        '',
        `Proposal for ${p.target}: ${p.how}.`,
        `  ${path.relative(wt, p.file)} (beside the state, never committed)`,
        'Read it against the 1.x file; take it (cp it over the 1.x file) when it is right, or re-make the',
        "copy's change on the 1.x file by hand. Only when the app's change added or changed an import (1.x's",
        'own imports are right already), rewrite them:',
        `  ${cmd(state, 'rewrite', wt, '--also', p.target, '--apply')}`
      )
    }
    L.push(
      '',
      'Acceptance: `pnpm typecheck` names no error in this file (errors elsewhere wait for their own items), and',
      'the app test that covers it passes once its own item is closed (`pnpm test api|ui|config <file>`).',
      `Close: ${done('--rung scaffold --note "<what the app\'s change is, in one line>"')}`
    )
    return L
  }

  if (item.kind === 'edit-sealed' || item.kind === 'edit-gone') {
    const home = s.home
    const tenFile = home?.path ? path.join(wt, home.path) : null
    const ev = obsoleteEvidence(s.diff, tenFile)
    const seams = seamHints(item)
    const moves = ctx.linked.filter(i => i.kind === 'import-app-added-to-kit-module')
    L.push(
      '',
      'The ladder: stop at the first rung that fits (loop.md beside the skill says how to decide):'
    )
    L.push(
      `  1 obsolete  ${ev ? `${ev.addedIn} of ${ev.added} added line(s) are in the 1.x file, ${ev.removedGone} of ${ev.removed} removed line(s) are gone from it${ev.likely ? ': 1.x likely does it already, read both to be sure' : ''}` : 'no 1.x file to compare'}`
    )
    const diffText = s.diff && existsSync(s.diff) ? readFileSync(s.diff, 'utf8') : null
    for (const k of knownObsolete(item.paths?.[0], diffText)) {
      L.push(
        `              obsolete: use ${k.use} (a known 0.x edit, ${k.id}; check it covers this one)`
      )
    }
    if (seams.length) {
      for (const h of seams) L.push(`  2 seam      ${h.seam}: ${h.where} (${h.doc})`)
    } else L.push('  2 seam      none known for this path: check seams.md beside the skill')
    if (moves.length) {
      for (const m of moves) {
        L.push(
          `  3 move      the app's ${m.source.names?.join(', ')} added here, imported by ${m.source.file}: move to ${moveHome(m.source)} (item ${m.id})`
        )
      }
    } else {
      L.push(
        "  3 move      no own code imports a name the copy added here; if the edit only adds the app's own code, move it to an app file"
      )
    }
    if (home?.package) {
      const tests = nearestTests(wt, home)
      L.push(
        `  4 edit      re-make the edit on ${home.path} directly: the app's from now on, merged by every kit upgrade`
      )
      if (tests.length) L.push(`              its nearest tests: ${tests.join(', ')}`)
    } else L.push('  4 edit      not offered: no 1.x home to edit')
    if (ctx.linked.length) {
      L.push(
        '',
        `Settled with this item (pass each with --also when you close it): ${ctx.linked.map(i => `${i.id} (${i.kind})`).join(', ')}`
      )
    }
    L.push(
      '',
      'Acceptance: `pnpm typecheck` with no error in the files this item touched, and the narrowest test: an',
      'edited package’s own tests (`TEST_KIT_PACKAGES=<package> pnpm test api|config packages/<package>/tests/<file>`;',
      'an app-owned plugin package’s are always collected: no variable),',
      'else the app test that uses the behaviour. An edited package file is expected: `pnpm kit:verify` lists it',
      'and every later upgrade merges it; no record. Obsolete: show the 1.x lines that do it, and change nothing.',
      `Close: ${done(`--rung <${RUNGS.join('|')}> --note "<the intent, in one line>"${ctx.linked.length ? ' [--also <id>]…' : ''}`)}`,
      '       (obsolete: add --nothing; a rung that needs the owner: --owner "<question>" instead)'
    )
    return L
  }

  const behaviourHow = BEHAVIOUR_ITEM_HOW[item.kind]
  if (behaviourHow) {
    L.push('', behaviourHow, `Close: ${done('--note "<what was done>"')}`)
    if (item.kind === 'behaviour-side-nav')
      L.push(
        '       (nothing to change once the person knows: add --nothing; to ask the owner: --owner "<question>")'
      )
    return L
  }

  const pluginHow = PLUGIN_ITEM_HOW[item.kind]
  if (pluginHow) {
    const file = s.diff ? (path.isAbsolute(s.diff) ? s.diff : path.join(wt, s.diff)) : null
    const block = file ? diffBlock(file, { full: ctx.full, wt }) : []
    if (block.length) L.push('', `The copy's change (${s.diff}):`, ...block)

    if (item.kind === 'plugin-convert-left') {
      const left = s.detail?.left ?? {}
      // A target inside the plugin moved into the package with it: followed to where it is now.
      const help = convertLeftHelp(left, left.to ? readIfThere(path.join(wt, left.to)) : null, {
        homeOf: p => currentHome(state, wt, p),
      })
      if (help.candidates.length) L.push('', `  candidates: ${help.candidates.join(', ')}`)
      for (const f of help.forms) L.push(`  public form: ${f}`)
      if (help.hint) L.push(`  self-path: ${help.hint}`)
    }
    L.push('', pluginHow)
    L.push(`Close: ${done('--note "<what was done>"')}`)
    return L
  }

  if (item.kind.startsWith('import-')) {
    L.push(
      `  ${s.file}:${s.line}  '${s.specifier}'${s.names?.length ? `  { ${s.names.join(', ')} }` : ''}`,
      `  ${s.detail}`
    )
    if (s.candidates?.length) L.push(`  candidates: ${s.candidates.join(', ')}`)
    for (const f of publicFormsOf(s.names))
      L.push(`  public form of ${f.names.join(', ')}: ${f.use}`)
    if (s.moveTo)
      L.push(`  move to: ${moveHome(s)} (with the sealed edit that added it, if still open)`)
    if (s.helper) L.push(`  test-kit helper: ${s.helper}`)
    L.push(
      '',
      'Acceptance: `pnpm typecheck` names no error in this file; the app test that covers it passes.',
      `Close: ${done('--note "<what it imports now>"')}`
    )
    return L
  }

  if (item.kind.startsWith('test-')) {
    const dir = path.join(wt, '.upgrade', `replant-${state.release.version}`, 'tests', item.id)
    if (existsSync(dir)) {
      const files = readdirSync(dir)
      const rel = name => {
        const f = files.find(x => x.startsWith(`${name}.`) || x === name)
        return f ? quote(path.join(path.relative(wt, dir), f)) : null
      }
      const [pin, copy, ten] = [
        rel('kit-at-pin'),
        rel('copy'),
        rel(`kit-at-${state.release.version}`),
      ]
      L.push('', `The three texts: ${path.relative(wt, dir)}/ (${files.join(', ')})`)
      if (pin && copy) L.push(`  the app's intent:  git diff --no-index ${pin} ${copy}`)
      if (pin && ten) L.push(`  what 1.x changed:  git diff --no-index ${pin} ${ten}`)
    }
    L.push(
      '',
      'Never weaken or delete an assertion to make it pass: the intent of the copy’s change stays, in an app test.',
      'Acceptance: the test file passes (`pnpm test api|ui|config <file>`).',
      `Close: ${done('--note "<what the test now checks>"')}`
    )
    return L
  }

  if (item.kind.startsWith('guidance-')) {
    if (s.sections) L.push(`  sections: ${JSON.stringify(s.sections).slice(0, 600)}`)
    L.push(
      '',
      'Acceptance: `node .claude/skills/rf-agent-docs/check.mjs --quiet` exits 0; no file over 40,000 characters.',
      `Close: ${done('--note "<what was moved or settled>"')}`
    )
    return L
  }

  if (item.kind.startsWith('main-')) {
    const c = s.commit
    const short = c?.slice(0, 12)
    L.push(
      `  main's commit ${short}: ${s.subject ?? ''}`,
      `  read it (the worktree shares the app's objects): git show ${short} -- ${item.paths.map(quote).join(' ')}`
    )
    for (const p of item.paths) {
      const home = currentHome(state, wt, p)
      if (home === p) {
        L.push(
          `  an own file at the same path takes it as a patch: git show ${short} -- ${quote(p)} | git apply --3way`
        )
      } else if (home) {
        L.push(
          `  ${p} is ${home} on the replant branch (moved by the rewrite or an item); an own file takes the change there:`,
          `    git show ${short} -- ${quote(p)} | sed ${quote(`s|${p}|${home}|g`)} | git apply --3way`
        )
      } else {
        L.push(
          `  ${p} is not on the replant branch: carry its intent by hand, or settle it with --nothing`
        )
      }
    }
    L.push(
      '',
      'Carry its change onto the 1.x tree the way its kind of file is carried (own file: as it is, imports rewritten; kit file: the ladder).',
      `Close: ${done('--note "<how it was carried>"')}`
    )
    return L
  }

  if (item.kind === 'carry-leftover') {
    if (s.proposal)
      L.push(`  proposal: ${s.proposal}${s.conflicts ? ` (${s.conflicts} conflict(s))` : ''}`)
    if (item.id.endsWith(':local-dev-vars')) {
      const from = path.join(state.copy.root ?? '<copy>', 'apps/web/.dev.vars')
      L.push(
        '',
        existsSync(from)
          ? `It holds credentials: copy it with cp and edit the one user name in place, never print it (${quote(from)}).`
          : `The copy has no ${quote(from)}: nothing to carry (close with --nothing).`,
        'Git ignores it, so closing commits nothing: the file in place is the change.'
      )
    }
    if (item.id === 'carry:migrations:generate') {
      const db = databaseEarly(state.items)
      L.push(
        '',
        ...(db.early
          ? [
              "Worked early: no open item edits a kit table, so the kit tables are 1.x's and the own ones are",
              'carried: this migration is the one the app ends with. Once it is in, every later `done` runs its',
              "kit tests on 1.x's schema. A later item that changes a table (an own table, a main commit)",
              'generates again in that item. `db:generate` loads the schema files: if one fails on an import,',
              'take that import item first (`next --id <id>`), then come back.',
            ]
          : [
              `Last: open items edit a kit table (${db.blockers.join(', ')}), so the schema is final only after them.`,
              'Until this item, the test database is built from the carried 0.x migrations: a kit test that reads a',
              "column 1.x added (`actor_kind`, a run's subject) fails. An item whose `done` fails only on that closes",
              `with --tests-failing "${DATABASE_ITEM}: the test database lacks 1.x's columns until it", and finish's gate runs it again.`,
            ]),
        '',
        "Generate from the composed schema (no database needed; with the app's local one up, `pnpm dev:db:up`,",
        'it also applies the migration to a scratch database), then check it:',
        '  pnpm db:generate --name replant',
        `  ${cmd(state, 'db-check', wt, 'apps/web/migrations/<n>_replant.sql', '--remove-superseded')}`,
        "A destructive statement it refuses is the owner's: write why in <n>_replant.explained.json only with their answer.",
        "Never against a real database: the live step is the person's, later, on a branch of production",
        '(`finish` prints it; docs/replant/database.md in the workbench).'
      )
    }
    L.push('', `Close: ${done('--note "<what was done>"')}  (nothing to do here: add --nothing)`)
    return L
  }

  L.push(
    '',
    `Fields: ${JSON.stringify(s).slice(0, 800)}`,
    `Close: ${done('--note "<what was done>"')}`
  )
  void wb
  return L
}

export async function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, {
    values: ['kind', 'id'],
    flags: ['json', 'reopen', 'all', 'full'],
  })
  if (parsed.error) {
    io.warn(`replant next: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant next: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  const loaded = loadLoop(realish(parsed.positional[0]))
  if (loaded.problem) {
    io.warn(`replant next: ${loaded.problem}`)
    return EXIT.refused
  }
  const { state, wt, inventory } = loaded
  placeSkill(wt, state.workbench)
  // Whether each new import item's file holds its specifier, before any item's work on it: the
  // evidence `import-gone` closes on later.
  if (observeImports(state, wt)) writeState(state)

  const doing = state.items.find(i => i.state === 'doing')
  if (!doing && !parsed.values.id) {
    let phases
    try {
      phases = await pendingPhases(state, wt, {
        planHasWrites: step => planHasWrites(step, wt, state.workbench),
      })
    } catch (err) {
      io.warn(`replant next: ${err.message}`)
      return EXIT.refused
    }
    // Once every step has run: the app's code 1.0 reads the same but draws or counts differently.
    if (!phases.length && state.loop.phases.behaviour !== 'done') {
      mergeItems(state, scanBehaviour(wt, state.items))
      state.loop.phases.behaviour = 'done'
    }
    writeState(state)
    if (phases.length) {
      const item = phases[0]
      if (item.source.applied) {
        state.items.push({ ...item, state: 'doing' })
        writeState(state)
      }
      return show(
        io,
        parsed,
        state,
        wt,
        { ...item, state: item.source.applied ? 'doing' : 'todo' },
        {
          open: orderedOpen(state.items).length,
          linked: [],
          inventory,
          resumed: false,
        }
      )
    }
  }

  if (parsed.flags.all) {
    if (parsed.values.id) {
      io.warn(`replant next: --all lists items; --id takes one\n\n${USAGE}`)
      return EXIT.usage
    }
    return listAll(io, parsed, state, wt)
  }

  const dirty = changedPaths(wt)
  let item = null
  let autoClosed = { closed: [], commit: null }
  if (parsed.values.id) {
    item = state.items.find(i => i.id === parsed.values.id)
    if (!item) {
      io.warn(`replant next: no item ${parsed.values.id} (\`status\` lists them)`)
      return EXIT.refused
    }
    if (item.state === 'done') {
      if (!parsed.flags.reopen) {
        io.warn(
          `replant next: ${item.id} is done ${item.commit ? `in ${item.commit.slice(0, 12)}` : '(recorded in closed.json, no commit yet)'}; a follow-up fix to it: \`next --id ${item.id} --reopen\``
        )
        return EXIT.refused
      }
      // A follow-up fix: the item is taken back, its earlier commit kept in its history, and
      // `done` closes it again in a commit of its own.
      item.reopened = [...(item.reopened ?? []), item.commit].filter(Boolean)
      item.state = 'todo'
      delete item.commit
      // A close no commit carries yet is taken back whole.
      dropClosed(wt, state.release.version, [item.id])
    }
    // Another item is doing with uncommitted changes: this one is shown to read, never taken
    // (a sibling's text, mid-work). Nothing is marked and nothing is written.
    if (doing && doing.id !== item.id && dirty.length && !parsed.flags.reopen) {
      return show(io, parsed, state, wt, item, {
        open: orderedOpen(state.items).length,
        linked: linkedItems(state, item),
        inventory,
        resumed: false,
        readOnly: doing.id,
        full: Boolean(parsed.flags.full),
      })
    }
    if (doing && doing.id !== item.id) {
      if (dirty.length) {
        io.warn(
          `replant next: ${doing.id} is doing, with uncommitted changes: close it, or undo them and set it aside (\`done … --deferred\`), before taking another (without --reopen, \`next --id\` shows it to read)`
        )
        return EXIT.refused
      }
      // Nothing of it is written yet: it goes back to todo, and keeps its place in the order.
      doing.state = 'todo'
    }
  } else if (doing) item = doing
  else {
    if (dirty.length) {
      io.warn(
        `replant next: the worktree has changes that belong to no item: ${dirty.slice(0, 8).join(', ')}${dirty.length > 8 ? ', …' : ''}`,
        'Every change is made inside an item. Take the item they belong to (`next --id <id>`) or undo them (`git checkout -- <path>` / `git clean`).'
      )
      return EXIT.refused
    }
    // What the rules decide closes first, in one commit, printed (never silently).
    autoClosed = autoClose(state, wt)
    const open = orderedOpen(state.items)
    const want = parsed.values.kind
    item = want ? open.find(i => i.kind === want || groupOf(i) === want) : open[0]
    if (!item) {
      const waiting = state.items.filter(i => i.state === 'owner' || i.state === 'deferred')
      if (!parsed.flags.json) io.log(...autoClosedLines(autoClosed))
      io.log(
        want
          ? `No open item of ${want}.`
          : `No open item left.${waiting.length ? ` ${waiting.length} set aside or waiting on the owner (\`status\`).` : ''} Next: ${cmd(state, 'finish', wt)}`
      )
      return EXIT.ok
    }
  }
  const resumed = item.state === 'doing'
  if (!resumed) {
    if (item.state === 'owner' || item.state === 'deferred') {
      // Taken back: the commit that set it aside no longer holds it there, or the next load
      // replays its trailer and `done --batch` finds it not open (#375).
      item.reopened = [...(item.reopened ?? []), item.commit].filter(Boolean)
      delete item.commit
      delete item.reason
    }
    item.state = 'doing'
    writeState(state)
  }
  return show(io, parsed, state, wt, item, {
    open: orderedOpen(state.items).length,
    linked: linkedItems(state, item),
    inventory,
    resumed,
    dirty,
    autoClosed,
    full: Boolean(parsed.flags.full),
  })
}

/** One line of text, at most `max` characters. */
const clip = (text, max = 110) => {
  const t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** The proposed close of an item, from what the tool already knows (the agent decides). */
function proposalOf(wt, item) {
  const s = item.source ?? {}
  if (item.kind === 'edit-sealed' || item.kind === 'edit-gone') {
    const ten = s.home?.path ? path.join(wt, s.home.path) : null
    const ev = obsoleteEvidence(s.diff, ten)
    const diffText = s.diff && existsSync(s.diff) ? readFileSync(s.diff, 'utf8') : null
    const known = knownObsolete(item.paths?.[0], diffText)[0]
    if (known) return `obsolete? use ${known.use}`
    if (ev?.likely) return 'obsolete? (its lines are all in the 1.x file)'
    const seams = seamHints(item)
    if (seams.length) return `seam? ${seams[0].seam}`
    return s.home?.package ? 'the ladder (judgement: next --id)' : 'gone: find where its job went'
  }
  if (item.kind === 'edit-scaffold') return 'scaffold: the three-way proposal (next --id writes it)'
  if (item.kind === 'import-signature' && s.candidates?.length)
    return `1.x's form: ${s.candidates[0]} (fit the calls to its signature)`
  if (item.kind.startsWith('import-')) {
    const form = publicFormsOf(s.names)[0]
    if (form) return `public form: ${form.use}`
    if (s.moveTo) return `move to ${s.moveTo} (with the edit that added it)`
    if (s.helper) return `test-kit helper: ${s.helper}`
    if (s.candidates?.length) return `choose among ${s.candidates.length} candidate(s)`
    return 're-point the import'
  }
  if (item.kind === 'carry-leftover') {
    if (s.proposal) return `take the proposal${s.conflicts ? ` (${s.conflicts} conflict(s))` : ''}`
    if (item.id === DATABASE_ITEM) return 'pnpm db:generate, then db-check'
    return 'read the description'
  }
  if (item.kind === 'test-reconcile' || item.kind === 'test-with-edit')
    return "1.x's test plus the app's intent (judgement)"
  if (item.kind.startsWith('test-')) return "the app's intent in an app test"
  if (item.kind.startsWith('guidance-')) return 'settle the text; the agent-docs check'
  if (item.kind.startsWith('main-')) return 'carry the commit where the file is now'
  if (item.kind === 'plugin-convert-left') {
    const left = s.detail?.left ?? {}
    const help = convertLeftHelp(left, null)
    if (help.forms.length)
      return `public form: ${help.forms[0]}${help.forms.length > 1 ? ` (+${help.forms.length - 1})` : ''}`
    if (left.kind === 'self-path') return "re-count `../` for the package's depth (next --id)"
    return 'a declared plugin entry (judgement)'
  }
  if (item.kind === 'plugin-check')
    return s.typecheck
      ? `fix the typecheck in ${Object.keys(s.typecheck).length} file(s)`
      : 'fix what plugin check reports'
  if (item.kind.startsWith('plugin-')) return 're-make on the package, or drop'
  return 'read its fields: next --id'
}

/** Where an item's long texts are on disk (diff, proposal, three texts), worktree-relative. */
function textsOf(state, wt, item) {
  const s = item.source ?? {}
  const out = []
  if (s.diff) {
    const file = path.isAbsolute(s.diff) ? s.diff : path.join(wt, s.diff)
    if (existsSync(file)) out.push(path.relative(wt, file))
  }
  if (s.proposal) out.push(s.proposal)
  if (item.kind.startsWith('test-')) {
    const dir = path.join(wt, '.upgrade', `replant-${state.release.version}`, 'tests', item.id)
    if (existsSync(dir)) out.push(`${path.relative(wt, dir)}/`)
  }
  return out
}

/** One item as a row: what `--all` prints. */
export function rowOf(state, wt, item) {
  const s = item.source ?? {}
  const summary = item.kind.startsWith('import-')
    ? `${s.file}:${s.line} '${s.specifier}'${s.names?.length ? ` { ${s.names.join(', ')} }` : ''}: ${s.detail ?? ''}`
    : item.kind.startsWith('main-')
      ? `${String(s.commit ?? '').slice(0, 12)} ${s.subject ?? ''}`
      : item.kind.startsWith('edit-')
        ? `${s.home?.path ?? '(retired)'}${s.edit ? ` +${s.edit.added ?? 0}/-${s.edit.removed ?? 0}` : ''}${s.recorded ? `; recorded: ${s.recorded.reason ?? ''}` : ''}`
        : (s.description ?? item.reason ?? detailText(s.detail))
  return {
    id: item.id,
    kind: item.kind,
    state: item.state,
    paths: [...new Set(item.paths ?? [])],
    summary: clip(summary),
    proposal: proposalOf(wt, item),
    texts: textsOf(state, wt, item),
  }
}

/**
 * `next --all [--kind <k>]`: every open item (of the kind or group) as one row, grouped by kind,
 * in the loop's order. Reads only: nothing is marked doing and nothing is refused; the rules close
 * what they decide first, when no item is doing and nothing is uncommitted.
 */
async function listAll(io, parsed, state, wt) {
  const dirty = changedPaths(wt)
  const doing = state.items.find(i => i.state === 'doing')
  const autoClosed = !doing && dirty.length === 0 ? autoClose(state, wt) : { closed: [] }
  const want = parsed.values.kind
  const open = orderedOpen(state.items).filter(i => !want || i.kind === want || groupOf(i) === want)
  const rows = open.map(i => rowOf(state, wt, i))
  // The database item is a carry leftover by kind, but its place is the loop's own: early, every
  // later `done` needs the columns its migration brings; late, it waits on the kit-table edits.
  const dbOpen = rows.some(r => r.id === DATABASE_ITEM)
  const db = dbOpen ? databaseEarly(state.items) : null
  const database = db ? { id: DATABASE_ITEM, early: db.early, blockers: db.blockers } : null
  if (parsed.flags.json) {
    io.log(
      JSON.stringify({ kind: want ?? null, autoClosed: autoClosed.closed, database, rows }, null, 2)
    )
    return EXIT.ok
  }
  const L = [...autoClosedLines(autoClosed)]
  if (rows.length === 0) {
    L.push(want ? `No open item of ${want}.` : 'No open item left.')
    io.log(...L)
    return EXIT.ok
  }
  // A carry leftover whose `done` runs tests waits for the unloadable plugin items: its own section.
  const testing = new Set(open.filter(i => groupOf(i) === 'carry' && runsTests(i)).map(i => i.id))
  const sectionOf = r =>
    r.id === DATABASE_ITEM ? 'database' : testing.has(r.id) ? `${r.kind}, runs tests` : r.kind
  const kinds = [...new Set(rows.map(sectionOf))]
  L.push(
    `${rows.length} open item(s)${want ? ` of ${want}` : ''}, in the loop's order (nothing marked doing):`
  )
  if (db?.early)
    L.push(
      `Do ${DATABASE_ITEM} right after the carry leftovers, before any batch of kit code: later \`done\` runs need 1.x's columns (its migration builds the test database their kit tests run on).`
    )
  const loadBreaking = open.filter(breaksModuleLoad)
  if (loadBreaking.length)
    L.push(
      `${loadBreaking.length} plugin item(s) leave a package whose modules do not load (${clip(
        [...new Set(loadBreaking.map(i => i.kind))].join(', '),
        60
      )}): they come before any item whose \`done\` runs tests, since every test that reaches the app's units fails on them until they are settled.`
    )
  for (const kind of kinds) {
    const of = rows.filter(r => sectionOf(r) === kind)
    L.push('', `## ${kind} (${of.length})`)
    if (kind === 'database')
      L.push(
        '',
        db.early
          ? "Do this first, after the carry leftovers: later `done` runs need 1.x's columns."
          : `Last: open items edit a kit table (${db.blockers.join(', ')}); until this item, a kit test that reads a column 1.x added fails (close those with --tests-failing "${DATABASE_ITEM}: …").`
      )
    L.push('', '| id | path(s) | what | proposed | texts |')
    L.push('| --- | --- | --- | --- | --- |')
    for (const r of of) {
      const cell = v => String(v).replaceAll('|', '\\|')
      L.push(
        `| ${cell(`${r.id}${r.state === 'doing' ? ' (doing)' : ''}`)} | ${cell(clip(r.paths.join(', '), 80))} | ${cell(r.summary)} | ${cell(r.proposal)} | ${cell(r.texts.join(', ') || '-')} |`
      )
    }
  }
  L.push(
    '',
    `One item in full: ${cmd(state, 'next', wt, '--id', '<id>')} (add --full for every diff whole).`,
    `Close a batch: write [{ "id", "note", "rung"?, "nothing"?, "tests-failing"?, "also"?, "files"? }, …] to a file, then`,
    `  ${cmd(state, 'done', wt, '--batch', '<decisions.json>')}`,
    'Judgement items (an edit to kit code, a test reconcile, a plugin-convert-left) one at a time or in a small batch, each with its note.'
  )
  io.log(...L)
  return EXIT.ok
}

/** The lines that say what the rules closed in this run (none: no line). */
export function autoClosedLines(autoClosed) {
  const { closed = [], commit } = autoClosed ?? {}
  if (closed.length === 0) return []
  return [
    `Closed by rule, nothing changed (${commit ? commit.slice(0, 12) : 'no commit: recorded in closed.json, which the next commit carries'}; the report lists them): ${closed.length} item(s)`,
    ...closed.map(c => `  ${c.id} (${c.rule}): ${c.reason}`),
    '',
  ]
}

async function show(io, parsed, state, wt, item, ctx) {
  const lines = await render(state, wt, item, ctx)
  const whole = ctx.resumed && ctx.dirty?.length ? git(wt, ['diff', 'HEAD']).out.split('\n') : []
  const diff =
    ctx.resumed && ctx.dirty?.length
      ? git(wt, ['diff', 'HEAD', '--stat']).out.trim() +
        '\n' +
        (ctx.full || whole.length <= INLINE_MAX
          ? whole.slice(0, ctx.full ? 2000 : 300).join('\n')
          : `(${whole.length} lines of diff, not inlined: \`git diff HEAD\`, or \`next --full\`)`)
      : null
  const untracked = ctx.resumed
    ? git(wt, ['ls-files', '--others', '--exclude-standard']).out.trim()
    : ''
  if (parsed.flags.json) {
    io.log(
      JSON.stringify(
        {
          item,
          group: groupOf(item),
          open: ctx.open,
          linked: ctx.linked.map(i => i.id),
          resumed: Boolean(ctx.resumed),
          ...(ctx.readOnly ? { readOnly: true, doing: ctx.readOnly } : {}),
          uncommitted: ctx.dirty ?? [],
          autoClosed: ctx.autoClosed?.closed ?? [],
          text: lines,
        },
        null,
        2
      )
    )
    return EXIT.ok
  }
  const readOnly = ctx.readOnly
    ? [
        `Read only: ${ctx.readOnly} is doing, with uncommitted changes; ${item.id} is shown, not taken (it stays ${item.state}). Close ${ctx.readOnly} first, then \`next --id ${item.id}\` takes it.`,
        '',
      ]
    : []
  io.log(...autoClosedLines(ctx.autoClosed), ...readOnly, ...lines)
  if (diff) {
    io.log('', 'Uncommitted, from before (finish it, or undo only this item’s paths):', diff)
    if (untracked) io.log(`untracked: ${untracked.split('\n').join(', ')}`)
  }
  return EXIT.ok
}
