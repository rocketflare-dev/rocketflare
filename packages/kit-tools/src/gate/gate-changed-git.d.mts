/**
 * Hand-written types for `gate-changed-git.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-boundaries.test.ts` typechecks against this.
 */
import type { WorkspacePackage } from './gate-changed.mjs'

export function resolveBase(
  root: string,
  ref?: string
): { base: string; label: string } | { error: string }
export function changedFiles(root: string, base: string): { changed: string[]; existing: string[] }
export function workspacePackages(root: string): WorkspacePackage[]
export function fsHelpers(root: string): string[]
