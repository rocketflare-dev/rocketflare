/** Hand-written types for `release.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const WORK_DIR: string
/** Why a link at `rel` to `target` may not be in a release, or null. */
export function linkProblem(rel: string, target: string): string | null
/** Remove a staging folder. */
export function dropStage(dir: string | null | undefined): void
