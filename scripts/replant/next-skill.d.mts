/** Hand-written types for `next-skill.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const SKILL_DIR: '.claude/skills/rf-replant'
export const EXCLUDE_LINE: string
export const EXCLUDE_COMMENT: string
export function excludeFileOf(wt: string): string
/** Copy the workbench's skill into the worktree, ignored through `info/exclude`; null without one. */
export function placeSkill(wt: string, workbench: string): string | null
export function removeSkill(wt: string): void
