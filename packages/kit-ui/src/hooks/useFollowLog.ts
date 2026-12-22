/**
 * Keep a chat log at its end while it grows.
 *
 * - Every new message, delta or card (`changes`) scrolls the log to its end.
 * - A card loads a moment after its message (lazily), and an answered one grows: while the reader
 *   is at the end, the log follows that growth too, so a card is never left half below the fold.
 *   A reader who scrolled up to read is left where they are.
 *
 * Put `logRef` on the scrolling log and `bottomRef` on an empty element after its last row.
 * jsdom has neither `ResizeObserver` nor `scrollIntoView`: both are cosmetic, and skipped there.
 */
import { type RefObject, useEffect, useRef } from 'react'

export function useFollowLog(changes: readonly unknown[]): {
  logRef: RefObject<HTMLDivElement | null>
  bottomRef: RefObject<HTMLDivElement | null>
} {
  const logRef = useRef<HTMLDivElement | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  // One key for what changed: scroll when it does, never on ref identity.
  const changed = changes.map(String).join('\u0000')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the changes
  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'end' })
  }, [changed])

  useEffect(() => {
    const log = logRef.current
    if (!log || typeof ResizeObserver === 'undefined') return
    let atEnd = true
    const onScroll = () => {
      atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80
    }
    const follow = new ResizeObserver(() => {
      if (atEnd) bottomRef.current?.scrollIntoView?.({ block: 'end' })
    })
    for (const child of Array.from(log.children)) follow.observe(child)
    const added = new MutationObserver(records => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof Element) follow.observe(node)
        }
      }
    })
    added.observe(log, { childList: true })
    log.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      follow.disconnect()
      added.disconnect()
      log.removeEventListener('scroll', onScroll)
    }
  }, [])

  return { logRef, bottomRef }
}
