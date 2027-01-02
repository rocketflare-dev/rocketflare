/** Hand-written types for `map-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { MapState, MapTicket } from './map-state.mjs'

export { KINDS, TICKET_KINDS } from './map-briefs.mjs'
export { openBuildLine, ruleCoverage, statusLine } from './map-state.mjs'

export const PHASES: readonly string[]
export const TYPECHECK: readonly string[]
export const UNIT_CHECK: readonly string[]

/** The opening line of the kit's `README.md`, which a copy's keeps until the app writes its own. */
export const KIT_README_LINE: string
/** True in an app whose `README.md` is still the kit's. */
export function readmeIsKits(root: string): boolean
export class MapError extends Error {
  code: number
  constructor(message: string, code?: number)
}

type Run = (args: readonly string[]) => number

export function runPnpm(root: string, args: readonly string[]): number
export function startBuild(
  root: string,
  input: {
    destination: string
    request?: string
    app?: boolean
    unattended?: boolean
    stage?: number
    rules?: string[]
    decisions?: string[]
    now?: Date
  }
): MapState
export function stageFromDesign(
  root: string,
  n: number
): { destination: string; request: string; rules: string[]; decisions: string[]; stage: number }
export function addRule(root: string, text: string): string
export function addSaid(root: string, text: string): void
export function addDecision(root: string, text: string): void
export function addFeature(
  root: string,
  name: string,
  options: { rules: string[]; agent?: boolean; import?: boolean }
): MapTicket[]
export function addTicket(
  root: string,
  kind: string,
  goal: string,
  options?: { rules?: string[]; after?: string[] }
): MapTicket
export type RuleLine = { file: string; name: string } | { notBuilt: string } | { bad: string }
export function parseRuleLines(text: string): Map<string, RuleLine[]>
export function reportProblems(
  root: string,
  ticket: { id: string; rules?: string[] },
  text: string
): string[]
export function done(
  root: string,
  what: string,
  text: string,
  options?: { run?: Run; now?: Date }
): string[]
export function sentences(text: string): string[]
export function walkProblems(
  state: MapState,
  request: string,
  text: string
): { problems: string[]; entries: { sentence: string; answer: string }[] }
export function phaseUnmet(root: string, state: MapState, phase: string): string[]
export function check(root: string): { open: boolean; lines: string[] }
export function next(root: string): string
export function reportSkeleton(state: MapState): string
export function stopBuild(root: string, reason: string, options?: { now?: Date }): string
