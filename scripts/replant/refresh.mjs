/**
 * `replant refresh <worktree>`: the copy's `main` moved on after the plant (the app kept
 * shipping). Its new commits become items, so the replant carries them like the rest of the app's
 * work, and the replant branch never has its history rewritten.
 *
 * **What it does.** Finds `main`'s commits since the branch point (`Replant-Base`, the `main` the
 * plant started from), and lists one item per file each commit changed: id
 * `main:<commit, 12 hex>:<path>`, kind `main-change`, with the change's status (A, M, D, R…) and
 * the commit's subject. A merge commit is one item (`main-merge`) only when its own resolution
 * changed something beyond its parents. Ids are stable: a second refresh adds the commits after
 * the first and keeps every item's state; an item is done when a commit on the replant branch
 * names it (`Replant-Item: <id>`). With `--apply` the items are written to the state; without, it
 * prints them.
 *
 * **What it never does**: commit, merge, rebase or touch `main`. The hand-over, once every item is
 * done and staging is checked, is the person's: in the worktree `git merge -s ours --no-edit main`
 * (main's history joins the branch, its tree stays the replant's), then `main` fast-forwards to
 * the branch (`git merge --ff-only <branch>` on `main`). After that merge a later refresh starts
 * from the merged `main` (a commit the branch holds is never listed), so nothing is listed twice.
 */
import path from 'node:path'
import { consoleIo, EXIT, parseArgs, quote, resolveCommit, worktrees } from './common.mjs'
import { mainItems } from './main-items.mjs'
import { countItems, mergeItems, writeState } from './state.mjs'
import { loadWorktreeState } from './status.mjs'

export const USAGE = `usage: node scripts/replant.mjs refresh <worktree> [--apply] [--main <branch>]

The copy's main moved on since the plant: list its new commits as items, one per file changed.
Never commits, merges or rewrites anything; --apply writes the items to the state file.

  --apply          record the items in the state (without: print them, write nothing)
  --main <branch>  the copy's main branch, when the state does not name it`

/** The hand-over commands, printed and never run. */
export function handoverLines({ worktree, copyRoot, branch, main }) {
  return [
    'The hand-over, once every item is done and staging is checked (the owner runs it; nothing is pushed):',
    `  git -C ${quote(worktree)} merge -s ours --no-edit ${main}`,
    `  git -C ${quote(copyRoot)} switch ${main} && git -C ${quote(copyRoot)} merge --ff-only ${branch}`,
  ]
}

export function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, { values: ['main'], flags: ['apply', 'json'] })
  if (parsed.error) {
    io.warn(`replant refresh: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant refresh: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  const loaded = loadWorktreeState(path.resolve(parsed.positional[0]), {
    main: parsed.values.main,
  })
  if (loaded.problem) {
    io.warn(`replant refresh: ${loaded.problem}`)
    return EXIT.refused
  }
  const { state, wt } = loaded
  const mainTip = resolveCommit(wt, `refs/heads/${state.copy.main}`)
  if (!mainTip) {
    io.warn(`replant refresh: the copy has no branch ${state.copy.main}`)
    return EXIT.refused
  }
  const found = mainItems(wt, state.copy.base, mainTip, 'HEAD')
  if (found.problem) {
    io.warn(`replant refresh: ${found.problem}`, 'Nothing was written.')
    return EXIT.refused
  }
  const known = new Set(state.items.map(i => i.id))
  const fresh = found.items.filter(i => !known.has(i.id))
  if (found.commits.length === 0) {
    io.log(`${state.copy.main} has not moved since the plant (${state.copy.base.slice(0, 12)}).`)
  } else {
    io.log(
      `${state.copy.main} has ${found.commits.length} commit(s) since the plant (${state.copy.base.slice(0, 12)}..${mainTip.slice(0, 12)}): ${found.items.length} item(s), ${fresh.length} new.`
    )
    for (const item of found.items) {
      const had = state.items.find(i => i.id === item.id)
      io.log(
        `  ${(had?.state ?? 'new').padEnd(8)} ${item.id}  ${item.source.status}  ${JSON.stringify(item.source.subject)}`
      )
    }
  }
  if (parsed.flags.apply) {
    mergeItems(state, found.items)
    state.refresh = { main: mainTip, at: new Date().toISOString() }
    writeState(state)
    const c = countItems(state.items)
    io.log(`Recorded in the state: ${c.todo} todo, ${c.done} done of ${state.items.length} items.`)
  } else if (fresh.length) io.log('Nothing was written. `--apply` records them in the state.')
  const copyRoot = worktrees(wt)[0]?.path ?? state.copy.root
  io.log(
    '',
    ...handoverLines({ worktree: wt, copyRoot, branch: state.branch, main: state.copy.main })
  )
  return EXIT.ok
}
