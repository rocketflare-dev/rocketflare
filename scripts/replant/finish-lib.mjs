/**
 * The replant report: what was carried, re-made, dropped, set aside and left for the owner, and
 * what the person does next. Built from the branch's history (every item's commit carries its
 * trailer, its rung and, as the subject, its one-line note), the inventory, and the app's
 * `.rocketflare.json`, so it can be written again from the branch alone. `finish.mjs` writes it to
 * `docs/app/replant-<version>.md`. Kit repository only.
 */
import { AUTO_RULES, autoTrailers } from './auto-close.mjs'
import { closedOf } from './closed.mjs'
import { TRAILER } from './common.mjs'
import { groupOf, LOOP_TRAILER } from './next-lib.mjs'

/** `| a | b |` with the pipes and newlines of each cell escaped. */
const row = cells =>
  `| ${cells
    .map(c =>
      String(c ?? '')
        .replaceAll('|', '\\|')
        .replace(/\s*\n\s*/g, ' ')
    )
    .join(' | ')} |`

/**
 * Every item commit of the branch: `{ id → { commit, note, rung, testsFailing, auto } }`, from the
 * trailers (`testsFailing`: closed with `--tests-failing`, its reason; else null; `auto`: the rule
 * that closed it, `Replant-Auto`, whose reason is its note; else null). A record a commit carries
 * (`Replant-Closed`, `closed.mjs`), or one no commit carries yet (`pendingCommit`, sha null), says
 * its own: `commit` is the commit that changed its files, the one its change was made in
 * (`--made-in`), or null when nothing changed.
 */
export function itemCommits(commits) {
  const out = {}
  for (const c of commits) {
    const rung = c.trailers[LOOP_TRAILER.rung]?.[0] ?? null
    const testsFailing = c.trailers[LOOP_TRAILER.testsFailing]?.[0] ?? null
    const note = (c.subject ?? '').replace(/^Replant [^:]+: /, '')
    const auto = autoTrailers(c.trailers)
    const records = closedOf(c.trailers)
    for (const id of c.trailers[TRAILER.item] ?? []) {
      const r = records[id]
      if (r) {
        out[id] = {
          commit: r.files ? c.sha : (r.madeIn ?? null),
          note: r.note,
          rung: r.rung ?? null,
          testsFailing: r.testsFailing ?? null,
          auto: r.auto ?? null,
        }
        continue
      }
      out[id] = auto[id]
        ? { commit: c.sha, note: auto[id].reason, rung, testsFailing, auto: auto[id].rule }
        : { commit: c.sha, note, rung, testsFailing, auto: null }
    }
  }
  return out
}

/**
 * `items` in runs closed by one decision: the items one commit closed with one note (a batch
 * decision with `"also"`, or a replayed group), in their order, so its note is printed once. An
 * item closed by rule keeps a row of its own: its note is its own reason.
 */
function byDecision(items, commits) {
  const groups = []
  const at = new Map()
  for (const i of items) {
    const c = commits[i.id]
    const key = c.auto ? null : `${c.commit}\0${c.note}\0${c.rung ?? ''}`
    if (key !== null && at.has(key)) {
      at.get(key).push(i)
      continue
    }
    const group = [i]
    groups.push(group)
    if (key !== null) at.set(key, group)
  }
  return groups
}

/** The commands of the database step, for this app (the workbench's `docs/replant/database.md`). */
export function databaseSteps({
  workbench,
  legacyRole,
  version,
  replantMigration = 'apps/web/migrations/<n>_replant.sql',
}) {
  const r = `node ${workbench}/scripts/replant.mjs`
  return [
    'Rehearse on a copy of production data first: a Neon branch of production, or a restored dump in a',
    'scratch database. Never production for the rehearsal. From the replant worktree:',
    '',
    '```sh',
    '# 1. Before: a snapshot (row counts, policies, grants, roles). Read-only.',
    `DATABASE_URL=<branch> DATABASE_DRIVER=<neon|postgres> ${r} parity snapshot before.json`,
    "# 2. The replanted app's migrate against the same branch (the role phase renames the role),",
    '#    with DATABASE_URL set to the branch:',
    'pnpm db:migrate',
    '# 3. After, and the compare:',
    `DATABASE_URL=<branch> ${r} parity snapshot after.json`,
    `${r} parity compare before.json after.json --role-map ${legacyRole}=rocketflare_app \\`,
    `  --added-by ${replantMigration}`,
    '```',
    '',
    '`compare` exits 0 only when every count, policy, grant and role attribute is equal, apart from',
    "what the replant's own migration adds (a new table with no rows, its policies and grants, listed",
    'as added). Keep the',
    'snapshots out of every repository. Then staging (its deploy migrates), then production.',
    '',
    `Rollback: \`ALTER ROLE rocketflare_app RENAME TO ${legacyRole};\` as the migration owner, then redeploy`,
    `the 0.x Worker. The columns ${version} added stay (additive); the app then stays on its 0.x line until it`,
    `replants again. The runbook: docs/replant/database.md in the workbench (${workbench}).`,
  ]
}

/** The hand-over commands: printed, never run. */
export function handOverSteps({
  workbench,
  wt,
  copyRoot,
  branch,
  main,
  legacyRole,
  version = 'the release',
}) {
  return [
    '```sh',
    `# ${main}'s commits since the branch point, as items; work each (next, done) before going on:`,
    `node ${workbench}/scripts/replant.mjs refresh ${wt} --apply`,
    `# record ${main}'s tip as merged; the tree stays the replant's:`,
    `git -C ${wt} merge -s ours --no-edit ${main}`,
    `# ${main} takes the replant (a fast-forward, in the app's own checkout):`,
    `git -C ${copyRoot} checkout ${main} && git -C ${copyRoot} merge --ff-only ${branch}`,
    `# the app checkout installs ${version}, and drops its pre-replant test database (its policies name the`,
    '# old role; `pnpm test` names the database it uses, then DROP DATABASE it on the test server):',
    `cd ${copyRoot} && pnpm install`,
    ...(legacyRole
      ? [
          `# where rocketflare_app already existed (a test or local server another replanted app's`,
          `# database made it on), db:migrate renamed nothing and ${legacyRole} stays beside it. Once`,
          '# it holds no policy and nothing connects as it, the migration owner on that server may',
          '# drop it (docs/RLS.md, "After a replant"; tooling never drops a role):',
          `#   DROP ROLE ${legacyRole};`,
          `#   (refused for the privileges it still holds: DROP OWNED BY ${legacyRole}; in each database first)`,
        ]
      : []),
    '```',
    '',
    'Then the owner pushes, when they choose. Nothing here pushes.',
  ]
}

/** The app's own release number and history, which the release seam kept over the rename's. */
function releaseSection(inventory, rootVersion, main) {
  const carried = (inventory.files ?? []).some(
    f => f.class === 'carry' && f.seam === 'release' && f.path === 'CHANGELOG.md'
  )
  return [
    "## The app's release number and changelog",
    '',
    `- Root \`package.json\` \`version\`: ${rootVersion ? `\`${rootVersion}\`` : '(not read)'}, the app's own release number, kept over the \`0.1.0\` the rename restarts a copy at (git tag == root version).`,
    carried
      ? `- \`CHANGELOG.md\`: the app's own, carried whole from \`${main ?? 'main'}\`.`
      : "- `CHANGELOG.md`: the app had none: 1.x's empty one is in its place.",
    '',
  ]
}

/**
 * The report's Markdown. `inventory` is the inventory's JSON; `items` the state's items;
 * `commits` the branch's item commits (`itemCommits`);
 * `dropped` the tests step's dropped list; `checks` what `finish` ran; `others` the branch's
 * commits that carry no `Replant-*` trailer; `rootVersion` the worktree's root version.
 */
export function renderReport({
  state,
  inventory,
  items,
  commits,
  dropped = [],
  checks = [],
  others = [],
  rootVersion = null,
  legacyRole,
}) {
  const v = state.release.version
  const s = inventory?.summary
  const L = [
    `# Replant to ${v}`,
    '',
    `${state.copy.app?.display ?? 'This app'} was replanted from kit ${state.copy.pin} to ${v} on the branch \`${state.branch}\`, planted ${state.at}, from \`${state.copy.main}\` at \`${state.copy.base?.slice(0, 12)}\`. This file is the record of what was carried, re-made, dropped and left; it is written by \`replant finish\` and is the app's own.`,
    '',
  ]
  if (s) {
    L.push(
      '## What the inventory found',
      '',
      row(['Measure', 'Count']),
      row(['---', '---']),
      row(['Tracked files', s.tracked]),
      row(['Identical to the kit, dropped (the fresh tree brings them)', s.identical?.all]),
      row(['Own files, carried', Object.values(s.own ?? {}).reduce((a, b) => a + b, 0)]),
      row([
        'Edited kit files (scaffold / sealed / retired)',
        `${s.edited?.scaffold ?? 0} / ${s.edited?.sealed ?? 0} / ${s.edited?.gone ?? 0}`,
      ]),
      row(['Changed kit tests', s.tests?.changed]),
      row(['Edited guidance files', s.guidance?.edited]),
      row([
        'Regenerated or machinery, never carried',
        Object.values(s.regenerated ?? {}).reduce((a, b) => a + b, 0),
      ]),
      row(['Mechanical carries', Object.values(s.carry ?? {}).reduce((a, b) => a + b, 0)]),
      ''
    )
  }
  const byState = st =>
    items.filter(i => i.state === st && i.kind !== 'carry' && i.kind !== 'recorded')
  const order = Object.keys(commits)
  const done = items
    .filter(i => i.state === 'done' && commits[i.id] && groupOf(i) !== 'phase')
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  const worked = done.filter(
    i => i.kind === 'carry-leftover' || (i.kind !== 'carry' && !i.id.startsWith('carry:'))
  )
  L.push('## How each item was closed', '')
  if (worked.length === 0) L.push('No item needed work.', '')
  else {
    L.push(
      row(['Item', 'Kind', 'Rung', 'What was done', 'Commit']),
      row(['---', '---', '---', '---', '---'])
    )
    for (const group of byDecision(worked, commits)) {
      const c = commits[group[0].id]
      L.push(
        row([
          group.map(i => `\`${i.id}\``).join(', '),
          [...new Set(group.map(i => i.kind))].join(', '),
          c.auto ? 'by rule' : (c.rung ?? ''),
          c.note,
          c.commit ? `\`${c.commit.slice(0, 12)}\`` : 'none: nothing changed',
        ])
      )
    }
    L.push('')
  }
  const byRule = worked.filter(i => commits[i.id].auto)
  if (byRule.length) {
    L.push(
      '## Closed by rule',
      '',
      'The tool closed these itself, changing nothing: the item and the worktree decided each with certainty (`scripts/replant/auto-close.mjs` in the kit). Read them: one that should have been worked is reopened with `next --id <id> --reopen`.',
      '',
      row(['Rule', 'Item', 'Why']),
      row(['---', '---', '---'])
    )
    for (const i of byRule) {
      const c = commits[i.id]
      L.push(row([`${c.auto}: ${AUTO_RULES[c.auto] ?? ''}`, `\`${i.id}\``, c.note]))
    }
    L.push('')
  }
  const edits = worked.filter(i => commits[i.id].rung === 'edit')
  L.push('## Kit package files this app edits', '')
  if (edits.length === 0) L.push('None: every kit package is as the release shipped it.', '')
  else {
    L.push(row(['Item', 'File', 'What was done']), row(['---', '---', '---']))
    for (const group of byDecision(edits, commits)) {
      const at = [
        ...new Set(group.map(i => i.source?.home?.path ?? i.paths?.[0] ?? '').filter(Boolean)),
      ]
      L.push(
        row([
          group.map(i => `\`${i.id}\``).join(', '),
          at.map(p => `\`${p}\``).join(', '),
          commits[group[0].id].note,
        ])
      )
    }
    L.push(
      '',
      '`pnpm kit:verify` lists them, and every kit upgrade merges them. A kit bug among them is worth reporting upstream; each is a place 1.x had no seam for what this app does.',
      ''
    )
  }
  const carried = items.filter(i => i.kind === 'plugin' && i.source?.carriedAs)
  if (carried.length) {
    const as = {
      published: 'the published package',
      own: "the app's own plugin",
      kit: "the kit's reference plugin",
    }
    L.push(
      '## Plugins',
      '',
      'Each 0.x plugin is a package now. A published one is its release for this kit with the edits re-made on it (`pnpm plugin upgrade` merges them); one the app had clearly diverged from, and the app’s own, were converted and are the app’s.',
      '',
      row(['Plugin', 'Carried as', 'Release', 'Copy changed (files edited / added, lines)']),
      row(['---', '---', '---', '---'])
    )
    for (const i of carried) {
      const d = i.source.divergence
      L.push(
        row([
          i.source.plugin,
          as[i.source.carriedAs] ?? i.source.carriedAs,
          i.source.release?.version ?? '',
          d ? `${d.edited} / ${d.added}, ${d.lines}` : '',
        ])
      )
    }
    L.push('')
  }
  const failing = worked.filter(i => commits[i.id].testsFailing)
  if (failing.length) {
    L.push(
      '## Closed with kit tests failing',
      '',
      'Each was closed with `--tests-failing`: the kit tests its change brought into the gate failed, waiting on another item. The gate below ran them all again.',
      ''
    )
    for (const i of failing) L.push(`- \`${i.id}\` (${i.kind}): ${commits[i.id].testsFailing}`)
    L.push('')
  }
  const deferred = byState('deferred')
  const owner = byState('owner')
  L.push('## Set aside', '')
  if (deferred.length === 0) L.push('None.', '')
  else for (const i of deferred) L.push(`- \`${i.id}\` (${i.kind}): ${i.reason ?? ''}`)
  if (deferred.length) L.push('')
  L.push('## Waiting on the owner', '')
  if (owner.length === 0) L.push('None.', '')
  else for (const i of owner) L.push(`- \`${i.id}\` (${i.kind}): ${i.reason ?? ''}`)
  if (owner.length) L.push('')
  if (inventory) L.push(...releaseSection(inventory, rootVersion, state.copy.main))
  const regenerated = (inventory?.files ?? []).filter(f => f.class === 'regenerated')
  L.push('## Dropped, not carried', '')
  if (regenerated.length) {
    L.push(
      'Generated files and kit machinery the copy had changed (1.x brings or regenerates its own):',
      ''
    )
    for (const f of regenerated) L.push(`- \`${f.path}\` (${f.kind ?? 'regenerated'})`)
    L.push('')
  }
  if (dropped.length) {
    L.push(
      'Kit tests the copy had changed, dropped by rule (the intent belongs in an app test):',
      ''
    )
    for (const d of dropped) L.push(`- \`${d.path}\`: ${d.why}`)
    L.push('')
  }
  if (!regenerated.length && !dropped.length)
    L.push('Nothing beyond the kit files the copy left alone.', '')
  if (others.length) {
    L.push(
      '## Other commits on the branch',
      '',
      'Commits that carry no item (a fix the gate asked for, made by hand):',
      '',
      ...others.map(c => `- \`${c.sha.slice(0, 12)}\` ${c.subject}`),
      ''
    )
  }
  L.push('## Checks run by `finish`', '')
  for (const c of checks) L.push(`- \`${c.command}\`: ${c.result}`)
  L.push(
    '',
    '## What the person does next',
    '',
    `1. Review the branch: \`git log --oneline ${state.copy.base?.slice(0, 12)}..${state.branch}\`, and this report.`,
    "2. Compare `docs/roles-table.md` with the old app's permissions (who may do what): a difference is a cell to set or a question for the owner.",
    '3. The database, on a branch of production data (below). Nothing here touches a real database.',
    "4. A staging deploy of the branch, with the owner's go-ahead (it needs a push): health, sign-in, every page of the app's own areas and plugins, one agent run, one upload.",
    "5. The owner's sign-off, then the hand-over (below).",
    '',
    '### The database',
    '',
    ...databaseSteps({ workbench: `<kit-${v}>`, legacyRole, version: v }),
    '',
    '### The hand-over',
    '',
    `\`<kit-${v}>\` is the kit checkout at ${v}, \`<replant>\` this worktree, \`<app>\` the app's own checkout.`,
    '',
    ...handOverSteps({
      workbench: `<kit-${v}>`,
      wt: '<replant>',
      copyRoot: '<app>',
      branch: state.branch,
      main: state.copy.main,
      legacyRole,
      version: v,
    }),
    ''
  )
  return `${L.join('\n')}\n`
}
