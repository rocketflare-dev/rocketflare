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
import { consoleIo, EXIT, git, parseArgs, quote, realish } from './common.mjs'
import { knownObsolete } from './known-obsolete.mjs'
import {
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
  scaffoldProposal,
  seamHints,
} from './next-lib.mjs'
import { placeSkill } from './next-skill.mjs'
import { publicFormsOf } from './public-forms.mjs'
import { writeState } from './state.mjs'

export const USAGE = `usage: node scripts/replant.mjs next <worktree> [--json] [--kind <kind|group>] [--id <id> [--reopen]]

The item loop's next step: one item, with what it needs, marked doing. A deterministic step not run
yet comes first. An item already doing is shown again with its uncommitted diff.

  --kind <k>   the first open item of this kind or group (${['phase', 'carry', 'scaffold', 'sealed', 'import', 'test', 'guidance', 'main', 'other', 'database'].join(', ')})
  --id <id>    this item (also one deferred or waiting on the owner: it is taken back)
  --reopen     with --id, a done item taken back for a follow-up fix (uncommitted changes
               included): \`done\` closes it again in a commit of its own, with its trailer
  --json       the item as JSON

Close it with \`done\`; \`status\` lists every item.`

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
  return `apps/web/src/${m[1]}/ (the importer's domain; a domain imports only its own folder, so not ${moveTo}), checked by \`pnpm test config apps/web/tests/config/units.test.ts\``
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

/** What the agent does with each kind of item the plugins step leaves. */
const PLUGIN_ITEM_HOW = {
  'plugin-edit':
    "Re-make the copy's change on the file named above: a package file is edited directly (`pnpm kit:verify` and `plugin upgrade` treat it as the app's edit, merged by each upgrade; no record); a scaffold file is the app's. An added file goes to the app's own code or is dropped. Read the copy's text with `git show <base>:<path>` (status prints the base). Obsolete when the package release already does it: close with --nothing.",
  'plugin-example-edit':
    "Re-make the copy's change on the reference plugin's 1.0 file named above, by the ladder: obsolete, seam, move, then a direct edit to the package file.",
  'plugin-convert':
    'Run the command named above in the worktree, settle what it leaves for the author, and prove it with `pnpm plugin check <id>` and `pnpm typecheck`.',
  'plugin-convert-left':
    '`plugin convert` could not settle this import: point it at a declared plugin entry (`docs/plugin-api.md`), an injected context or the plugin’s own module, then `pnpm plugin check <id>`.',
  'plugin-lint':
    'Run `pnpm exec biome check --write <the package>` in the worktree, fix what it leaves by hand (an unused suppression comment the conversion carried: delete it), until `pnpm exec biome check <the package>` passes.',
  'plugin-add':
    'Run the command named above in the worktree, then `pnpm install`; prove it with `pnpm plugin check <id>`.',
  'plugin-unresolved':
    'Settle it as the item says (the clone, or `--own <id>` when the app has diverged), then run `plugins --apply` again: its commit closes this item.',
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
      const src = step === 'plugins' ? ['--plugin-source', '<clone>'] : []
      L.push(
        '',
        'Run it as a plan, show the person what it will write, then apply it:',
        `  ${cmd(state, step, wt, ...src)}`,
        `  ${cmd(state, step, wt, ...src, '--apply')}`,
        ...(step === 'plugins'
          ? [
              'Give `--plugin-source <clone>` once per plugin installed from a repository: the same clones',
              "`inventory` took (each clone's origin is the plugin's repository URL). A published plugin",
              'becomes its package release for this kit (`plugin add` from the clone), the copy’s edits to it',
              'items re-made on the package; without a clone it is not carried. The app’s own plugins are',
              'converted (`plugin convert`). Read the plan’s divergence line for each published plugin the',
              'app edited: when it has clearly diverged (most of it rewritten), carry it as the app’s own',
              'with `--own <id>`, and say why to the person. The choice is recorded per plugin.',
            ]
          : []),
        `Then \`next\` again.${step === 'rewrite' ? ' Its writes are left uncommitted for review: `next` shows them as the item phase:rewrite.' : ''}`
      )
    }
    return L
  }

  if (item.paths?.length) L.push(`  paths: ${[...new Set(item.paths)].join(', ')}`)
  if (s.description) L.push(`  ${s.description}`)
  if (s.detail) L.push(`  detail: ${detailText(s.detail)}`)
  if (item.reason) L.push(`  ${item.reason}`)

  if (item.kind === 'edit-sealed' || item.kind === 'edit-gone' || item.kind === 'edit-scaffold') {
    const home = s.home
    if (home?.path) {
      const kc = home.kitChange
      L.push(
        `  1.0 home: ${home.path} (${home.kind}${home.package ? `, ${home.package} ${home.module} ${home.tier}` : ''})${kc ? `; the kit changed it +${kc.added}/-${kc.removed} between the pin and 1.0` : ''}`
      )
    } else L.push('  1.0 home: none (1.0 retired this file)')
    if (s.recorded) {
      L.push(
        `  recorded in the copy's localEdits (${s.recorded.kind ?? 'no kind'}): ${s.recorded.reason ?? 'no reason recorded'}`
      )
    }
    const diff = readDiff(s.diff)
    L.push(
      '',
      `The copy's change against the kit at the pin (both sides in the copy's names and formatted; ${s.diff ?? 'no diff'}):`
    )
    for (const l of diff.lines) L.push(`  ${l}`)
    if (diff.total > diff.lines.length)
      L.push(`  … ${diff.total - diff.lines.length} more line(s) in the file`)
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
        'Read it against the 1.0 file; take it (cp it over the 1.0 file) when it is right, or re-make the',
        "copy's change on the 1.0 file by hand. Only when the app's change added or changed an import (1.0's",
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
      `  1 obsolete  ${ev ? `${ev.addedIn} of ${ev.added} added line(s) are in the 1.0 file, ${ev.removedGone} of ${ev.removed} removed line(s) are gone from it${ev.likely ? ': 1.0 likely does it already, read both to be sure' : ''}` : 'no 1.0 file to compare'}`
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
    } else L.push('  4 edit      not offered: no 1.0 home to edit')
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
      'and every later upgrade merges it; no record. Obsolete: show the 1.0 lines that do it, and change nothing.',
      `Close: ${done(`--rung <${RUNGS.join('|')}> --note "<the intent, in one line>"${ctx.linked.length ? ' [--also <id>]…' : ''}`)}`,
      '       (obsolete: add --nothing; a rung that needs the owner: --owner "<question>" instead)'
    )
    return L
  }

  const pluginHow = PLUGIN_ITEM_HOW[item.kind]
  if (pluginHow) {
    const diff = s.diff ? readDiff(path.isAbsolute(s.diff) ? s.diff : path.join(wt, s.diff)) : null
    if (diff?.total) {
      L.push('', `The copy's change (${s.diff}):`)
      for (const l of diff.lines) L.push(`  ${l}`)
      if (diff.total > diff.lines.length)
        L.push(`  … ${diff.total - diff.lines.length} more line(s) in the file`)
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
      if (pin && ten) L.push(`  what 1.0 changed:  git diff --no-index ${pin} ${ten}`)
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
      'Carry its change onto the 1.0 tree the way its kind of file is carried (own file: as it is, imports rewritten; kit file: the ladder).',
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
              "Worked early: no open item edits a kit table, so the kit tables are 1.0's and the own ones are",
              'carried: this migration is the one the app ends with. Once it is in, every later `done` runs its',
              "kit tests on 1.0's schema. A later item that changes a table (an own table, a main commit)",
              'generates again in that item. `db:generate` loads the schema files: if one fails on an import,',
              'take that import item first (`next --id <id>`), then come back.',
            ]
          : [
              `Last: open items edit a kit table (${db.blockers.join(', ')}), so the schema is final only after them.`,
              'Until this item, the test database is built from the carried 0.x migrations: a kit test that reads a',
              "column 1.0 added (`actor_kind`, a run's subject) fails. An item whose `done` fails only on that closes",
              `with --tests-failing "${DATABASE_ITEM}: the test database lacks 1.0's columns until it", and finish's gate runs it again.`,
            ]),
        '',
        "Generate from the composed schema (no database needed; with the app's local one up, `pnpm dev:db:up`,",
        'it also applies the migration to a scratch database), then check it:',
        '  pnpm db:generate --name replant',
        `  ${cmd(state, 'db-check', 'apps/web/migrations/<n>_replant.sql', '--remove-superseded')}`,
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
  const parsed = parseArgs(argv, { values: ['kind', 'id'], flags: ['json', 'reopen'] })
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
          `replant next: ${item.id} is done in ${item.commit?.slice(0, 12)}; a follow-up fix to it: \`next --id ${item.id} --reopen\``
        )
        return EXIT.refused
      }
      // A follow-up fix: the item is taken back, its earlier commit kept in its history, and
      // `done` closes it again in a commit of its own.
      item.reopened = [...(item.reopened ?? []), item.commit].filter(Boolean)
      item.state = 'todo'
      delete item.commit
    }
    if (doing && doing.id !== item.id) {
      if (dirty.length) {
        io.warn(
          `replant next: ${doing.id} is doing, with uncommitted changes: close it, or undo them and set it aside (\`done … --deferred\`), before taking another`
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
    for (const k of ['reason'])
      if (item.state === 'owner' || item.state === 'deferred') delete item[k]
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
  })
}

/** The lines that say what the rules closed in this run (none: no line). */
export function autoClosedLines(autoClosed) {
  const { closed = [], commit } = autoClosed ?? {}
  if (closed.length === 0) return []
  return [
    `Closed by rule, nothing changed (${commit?.slice(0, 12)}; the report lists them): ${closed.length} item(s)`,
    ...closed.map(c => `  ${c.id} (${c.rule}): ${c.reason}`),
    '',
  ]
}

async function show(io, parsed, state, wt, item, ctx) {
  const lines = await render(state, wt, item, ctx)
  const diff =
    ctx.resumed && ctx.dirty?.length
      ? git(wt, ['diff', 'HEAD', '--stat']).out.trim() +
        '\n' +
        git(wt, ['diff', 'HEAD']).out.split('\n').slice(0, 300).join('\n')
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
  io.log(...autoClosedLines(ctx.autoClosed), ...lines)
  if (diff) {
    io.log('', 'Uncommitted, from before (finish it, or undo only this item’s paths):', diff)
    if (untracked) io.log(`untracked: ${untracked.split('\n').join(', ')}`)
  }
  return EXIT.ok
}
