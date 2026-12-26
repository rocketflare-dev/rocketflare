/**
 * What day it is for the person, told to the model on every chat turn: a model has no clock, and
 * one that guesses reads the wrong week and offers a write in the wrong year. The day, never the
 * time: it sits before the conversation, so a line that changed each minute would undo the
 * provider's prompt cache on every turn.
 */
import type { SystemPrompt } from '../models/types'

/** `value` when it is a time zone this runtime knows, else null. A browser's word, so checked. */
export function knownTimeZone(value: string | null | undefined): string | null {
  if (!value || value.length > 64) return null
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: value }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

/** "Today is Saturday 26 December 2026 (2026-12-26) in Europe/Amsterdam (GMT+01:00)…" */
export function todayLine(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZoneName: 'longOffset',
    })
      .formatToParts(now)
      .map(part => [part.type, part.value])
  )
  const iso = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  return `Today is ${parts.weekday} ${parts.day} ${parts.month} ${parts.year} (${iso}) in ${timeZone} (${parts.timeZoneName}), the person's time zone. Work out "today", "tomorrow", "this week" and any date without a year from it, never from memory.`
}

/** `system` with {@link todayLine} first in its volatile half: the cached prefix stays the same. */
export function withToday(system: SystemPrompt, line: string): SystemPrompt {
  if (typeof system === 'string') return { stable: system, volatile: line }
  return {
    stable: system.stable,
    volatile: system.volatile?.trim() ? `${line}\n\n${system.volatile}` : line,
  }
}
