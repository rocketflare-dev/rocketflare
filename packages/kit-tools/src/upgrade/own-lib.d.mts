/** Hand-written types for `own-lib.mjs` (the workspace has no `allowJs`). */
import type { OwnershipRecord } from './ownership.d.mts'

export const PLAN_FORMAT: number
export const OWN_MODES: readonly ['copy-out', 'patch', 'eject', 'release']
export const COPY_HOMES: Readonly<Record<string, string>>

export interface OwnRequest {
  piece?: string | null
  mode?: string | null
  to?: string
  reason?: string
  kind?: string
  save?: boolean
  all?: boolean
  discard?: boolean
}

export interface OwnPlan {
  format: number
  piece: string | null
  mode: string | null
  status: 'plan' | 'unchanged' | 'refused'
  summary: string
  record: { key: string; before: OwnershipRecord | null; after: OwnershipRecord | null } | null
  conversion: {
    converted: { path: string; id: string }[]
    dropped: { path: string; kind: string; reason: string }[]
    skipped: { path: string | null; why: string }[]
  } | null
  writes: { path: string; action: 'write' | 'create' | 'delete'; why: string }[]
  notes: string[]
  refusal: { reason: string; instead: string[] } | null
  owned?: ({ key: string } & OwnershipRecord)[]
  patch?: { path: string; files: string[] }
  copy?: { from: string; to: string; importers: string[]; specifiers: string[] }
  ejected?: string[]
  diff?: string
  ops: unknown
}

export interface OwnResult {
  written: string[]
  formatted: string | null
  reformatted: { ran: boolean; changed: string[] } | null
  verify: { status: string; exitCode: number }
}

export function defaultCopyDestination(id: string, file: string): string
export function workspaceOf(rel: string): string | null
export function exportsOf(
  pkg: unknown,
  file: string
): { subpath: string; tier: 'public' | 'kit-internal' }[]
export function identityReason(source: string): string | null
export function shippedBytes(
  root: string,
  rel: string,
  expected: string,
  options?: { part?: unknown; version?: string | null }
): Buffer | null
export function ownContext(root: string): unknown
export function planOwn(root: string, request: OwnRequest): OwnPlan
export function applyPlan(root: string, plan: OwnPlan): OwnResult
export function formatPackages(root: string, ids: string[]): { ran: boolean; changed: string[] }
export function applyCommand(request: OwnRequest): string
export function renderPlan(plan: OwnPlan, request: OwnRequest, result?: OwnResult | null): string
export function planJson(
  plan: OwnPlan,
  result?: OwnResult | null
): Omit<OwnPlan, 'ops' | 'status'> & { status: string; result?: OwnResult }
