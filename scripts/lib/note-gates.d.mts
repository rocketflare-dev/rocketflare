/** Hand-written types for `note-gates.mjs`. Keep in step with the exports there. */
import type { UpgradePlan } from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'

/** A release or target tree on disk: its files, version and commit. */
export interface Tree {
  dir: string
  files: string[]
  version: string
  commit: string
}

/** The note's steps by state and the porting-note items listed. */
export interface NoteSummary {
  status: string
  steps: number
  byState: Record<string, number>
  items: number
  todo: { applies: string | null; warning: string | null; text: string }[]
}

export type Plan = UpgradePlan

export const KIT_ROOT: string
export const UNRELEASED: string
export const PLAN_DATE: string
export function git(cwd: string, ...args: string[]): string
export function nextVersion(v: string): string
export function releaseAt(tag: string, dir: string, options?: { root?: string }): Tree
export function targetTree(
  dir: string,
  version: string,
  previous: string,
  options?: { root?: string }
): Tree
export function renamedApp(base: Tree, dir: string, options?: { slug?: string; name?: string }): string
export function editApp(
  dir: string,
  edits: Record<string, string | ((old: string) => string)>,
  message?: string
): void
export function planOver(options: { root: string; base: Tree; target: Tree; work: string }): Plan
export function noteSummary(plan: Plan, version: string): NoteSummary
export function gatedStepProblems(plan: Plan, version: string): string[]
