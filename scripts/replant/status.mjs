/**
 * `replant status <worktree>`: where the replant stands, the phases and the items by state.
 *
 * The state file is a cache of the branch's history plus the work not done yet. When it is
 * missing it is rebuilt from the commit trailers (`stateFromHistory`): the release, the pin, the
 * branch point, the phases done, and every item a commit names as done; `main`'s commits since the
 * branch point are listed again as items (`refresh`'s rule). When it is stale (the branch moved
 * past what it records, or a commit finished something it still shows open) the history wins.
 * Either way the corrected file is written back: it is the replant's own cache, ignored by git, and
 * nothing else is written.
 */
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { applyClosed, readClosed } from './closed.mjs'
import {
  consoleIo,
  EXIT,
  git,
  gitOut,
  parseArgs,
  realish,
  resolveCommit,
  WORKBENCH,
  worktrees,
} from './common.mjs'
import { mainItems } from './main-items.mjs'
import {
  countItems,
  ITEM_STATES,
  mergeItems,
  newState,
  readState,
  reconcile,
  setPhase,
  stateFromHistory,
  writeState,
} from './state.mjs'

export const USAGE = `usage: node scripts/replant.mjs status <worktree> [--json] [--main <branch>]

Where the replant in <worktree> stands: its phases and its items by state. A missing or stale state
file is rebuilt from the branch's commit trailers and written back (the only write).

  --json           the state as JSON
  --main <branch>  the copy's main branch, when the state does not name it`

/** The versions with a state folder in `wt` (`.upgrade/replant-<version>/`). */
function stateVersions(wt) {
  const dir = path.join(wt, '.upgrade')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map(n => /^replant-(\d+\.\d+\.\d+)$/.exec(n)?.[1])
    .filter(Boolean)
}

/**
 * The state of the replant worktree `wt`, checked against its history: `{ state, wt, notes }` or
 * `{ problem }`. Rebuilt (and written) when the file is missing; reconciled (and written) when
 * stale.
 */
export function loadWorktreeState(wtPath, { main } = {}) {
  const wt = realish(wtPath)
  const top = git(wt, ['rev-parse', '--show-toplevel'])
  if (!top.ok || realish(top.out.trim()) !== wt) {
    return { problem: `${wt} is not a replant worktree (not a git worktree's top level)` }
  }
  const head = resolveCommit(wt, 'HEAD')
  // By its sha: the loop reads the same history again (`loopHistory`), and a sha's is kept.
  const history = head ? stateFromHistory(wt, head) : null
  const versions = stateVersions(wt)
  const version = history?.release.version ?? versions[0] ?? null
  if (!version) return { problem: `${wt} has no replant: no state file and no plant commit` }
  const read = readState(wt, version)
  if (read.problem) return { problem: read.problem }
  const notes = []
  let state = read.state
  if (!state) {
    if (!history) {
      return {
        problem: `${wt} has no state file and no plant commit yet: run plant again to start it over`,
      }
    }
    state = rebuild(wt, history, { main })
    notes.push('the state file was missing: rebuilt from the commit trailers')
  } else if (history && state.release.commit !== history.release.commit) {
    return {
      problem: `the state file names release commit ${state.release.commit.slice(0, 12)}, the plant commit ${history.release.commit?.slice(0, 12)}`,
    }
  }
  const { changed } = reconcile(state, history, head)
  // The closes no commit carries yet (`closed.mjs`): done, after the branch's own record.
  const recorded = applyClosed(state, readClosed(wt, version))
  if (recorded.length)
    changed.push(`item(s) ${recorded.join(', ')} done in closed.json, no commit yet`)
  if (changed.length && read.state) {
    notes.push(`the state file was stale: ${changed.join('; ')}`)
    state.rebuilt = 'stale: brought into line with the commit trailers'
  }
  if (!read.state || changed.length) writeState(state)
  return { state, wt, notes, head }
}

/** A state from history alone, for a worktree whose file is gone. */
function rebuild(wt, history, { main }) {
  const copyRoot = worktrees(wt)[0]?.path ?? null
  const planted = JSON.parse(gitOut(wt, ['show', `${history.plant}:.rocketflare.json`]))
  const mainName = history.main ?? main ?? 'main'
  const state = newState({
    release: {
      version: history.release.version,
      commit: history.release.commit,
      tree: null,
      source: null,
    },
    workbench: WORKBENCH,
    copy: {
      root: copyRoot,
      main: mainName,
      base: history.base,
      pin: history.from,
      app: {
        slug: planted.app?.slug,
        display: planted.app?.display,
        domain: planted.app?.domain,
      },
    },
    branch: gitOut(wt, ['symbolic-ref', '--quiet', '--short', 'HEAD']).trim(),
    worktree: wt,
    at: planted.replanted?.at ?? null,
  })
  setPhase(state, 'plant', { state: 'done', commit: history.plant })
  const mainTip = resolveCommit(wt, `refs/heads/${mainName}`)
  if (mainTip && history.base) {
    const found = mainItems(wt, history.base, mainTip, 'HEAD')
    if (!found.problem) {
      mergeItems(state, found.items)
      state.refresh = { main: mainTip, at: new Date().toISOString() }
    }
  }
  state.rebuilt = 'the state file was missing: rebuilt from the commit trailers'
  return state
}

/** The status, as lines. */
export function statusLines(state, { wt, notes }) {
  const c = countItems(state.items)
  const lines = [
    `Replant of ${state.copy.root ?? 'the copy'} onto ${state.release.version} (${state.release.commit?.slice(0, 12) ?? '?'}), from ${state.copy.pin ?? '?'}`,
    `  branch ${state.branch} in ${wt}, branched from ${state.copy.main} at ${state.copy.base?.slice(0, 12) ?? '?'}`,
    `  phases: ${state.phases.map(p => `${p.id} ${p.state}${p.commit ? ` (${p.commit.slice(0, 12)})` : p.step ? ` (after ${p.step})` : ''}`).join(' · ')}`,
    `  items: ${ITEM_STATES.map(s => `${c[s]} ${s}`).join(' · ')}`,
  ]
  for (const s of ITEM_STATES) {
    for (const item of state.items.filter(i => i.state === s)) {
      const why = item.reason ? `  (${item.reason})` : ''
      lines.push(`    ${s.padEnd(8)} ${item.id}  ${item.kind}${why}`)
    }
  }
  const mainTip = state.copy.main ? resolveCommit(wt, `refs/heads/${state.copy.main}`) : null
  if (mainTip && state.refresh?.main !== mainTip && mainTip !== state.copy.base) {
    lines.push(`  ${state.copy.main} moved since the last refresh: run refresh to list its commits`)
  }
  const failed = state.phases.find(p => p.error)
  if (failed) lines.push(`  ${failed.id} stopped: ${failed.error}`)
  for (const n of notes) lines.push(`note: ${n}`)
  if (state.inventory === null) {
    lines.push(
      "note: the inventory's items are not in the state (`replant inventory` lists them); they are not in the commit trailers until each is done"
    )
  }
  return lines
}

export function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, { values: ['main'], flags: ['json'] })
  if (parsed.error) {
    io.warn(`replant status: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant status: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  const loaded = loadWorktreeState(parsed.positional[0], { main: parsed.values.main })
  if (loaded.problem) {
    io.warn(`replant status: ${loaded.problem}`)
    return EXIT.refused
  }
  if (parsed.flags.json) io.log(JSON.stringify(loaded.state, null, 2))
  else io.log(...statusLines(loaded.state, loaded))
  return EXIT.ok
}
