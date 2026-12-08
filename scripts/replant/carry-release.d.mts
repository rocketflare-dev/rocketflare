/** Hand-written types for `carry-release.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { CarrySeam } from './carry-hooks.mjs'

export const ROOT_PACKAGE: string
export const CHANGELOG: string
export function withVersion(packageJson: string, version: string): string | null
export const seam: CarrySeam
