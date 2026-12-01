/**
 * The `group_in_use` 409 a group or group-type delete answers while it still controls access: how
 * much content the delete is about to narrow, one count per restrictable resource. The KEYS are
 * whatever the server's restrictable resources are — the core `documents`, plus one per installed
 * plugin (the analytics plugin's `dashboards`) — so this is read generically rather than as a fixed
 * pair. Zeroes are included by the server on purpose: the sentence says what the whole organisation
 * would lose, not only the non-empty parts.
 */
import { ApiError } from '@/ui/lib/api-client'

export type GroupInUse = Record<string, number>

/** The counts from a `group_in_use` refusal, or null for any other error. */
export function groupInUseFrom(err: unknown): GroupInUse | null {
  if (!(err instanceof ApiError) || err.code !== 'group_in_use') return null
  const details = err.details
  if (!details || typeof details !== 'object') return null
  const counts: GroupInUse = {}
  for (const [key, value] of Object.entries(details as Record<string, unknown>)) {
    if (typeof value === 'number') counts[key] = value
  }
  return counts
}

/** `3 documents and 1 dashboard` — the usage keys are already plural, so 1 drops the trailing s. */
export function describeInUse(inUse: GroupInUse): string {
  return Object.entries(inUse)
    .map(([key, n]) => `${n} ${n === 1 ? key.replace(/s$/, '') : key}`)
    .join(' and ')
}
