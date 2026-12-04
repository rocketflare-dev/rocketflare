/**
 * The temporary `rf-replant` skill in a replant worktree. The item loop runs in a Claude session
 * opened IN the worktree, under the app's own 1.0 guard; the skill it follows lives in the kit
 * (kit-only), so `plant` (and every `next`) places a copy at `<worktree>/.claude/skills/rf-replant/`
 * and `finish` removes it. It is never committed: one line in the repository's `info/exclude`
 * (git's per-repository ignore file, shared by its worktrees, never committed) ignores it, so it
 * never shows in `git status` and `git add -A` never takes it. The copy's own checkout has no such
 * folder, so the line changes nothing there. Kit repository only.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gitOut } from './common.mjs'

/** Where the skill sits in a worktree, from its root. */
export const SKILL_DIR = '.claude/skills/rf-replant'
/** The exclude line, and the comment above it that `removeSkill` finds it by. */
export const EXCLUDE_LINE = `/${SKILL_DIR}/`
export const EXCLUDE_COMMENT =
  '# the replant: the temporary rf-replant skill in the replant worktree (removed by `replant finish`)'

/** The repository's `info/exclude` file, as git resolves it for the worktree `wt`. */
export function excludeFileOf(wt) {
  const rel = gitOut(wt, ['rev-parse', '--git-path', 'info/exclude']).trim()
  return path.resolve(wt, rel)
}

/**
 * Copy the workbench's skill into `wt` and make git ignore it. Idempotent: the files are written
 * again from the workbench (so a fixed skill reaches a running replant), the line added once.
 * Returns the skill's folder, or null when the workbench has no skill.
 */
export function placeSkill(wt, workbench) {
  const from = path.join(workbench, SKILL_DIR)
  if (!existsSync(path.join(from, 'SKILL.md'))) return null
  const exclude = excludeFileOf(wt)
  const text = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  if (!text.split('\n').includes(EXCLUDE_LINE)) {
    mkdirSync(path.dirname(exclude), { recursive: true })
    const sep = text === '' || text.endsWith('\n') ? '' : '\n'
    writeFileSync(exclude, `${text}${sep}${EXCLUDE_COMMENT}\n${EXCLUDE_LINE}\n`)
  }
  const to = path.join(wt, SKILL_DIR)
  rmSync(to, { recursive: true, force: true })
  mkdirSync(path.dirname(to), { recursive: true })
  cpSync(from, to, { recursive: true })
  return to
}

/** Remove the skill from `wt` and its line (and comment) from `info/exclude`. */
export function removeSkill(wt) {
  rmSync(path.join(wt, SKILL_DIR), { recursive: true, force: true })
  const exclude = excludeFileOf(wt)
  if (!existsSync(exclude)) return
  const kept = readFileSync(exclude, 'utf8')
    .split('\n')
    .filter(l => l !== EXCLUDE_LINE && l !== EXCLUDE_COMMENT)
  writeFileSync(exclude, kept.join('\n'))
}
