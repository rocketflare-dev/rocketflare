/**
 * A form field's draft that follows the server: it starts as `empty`, and every time `source`
 * changes (a new object from the query cache, which keeps the same object while the data is
 * unchanged) the draft is reset to `select(source)`. Edits in between are the person's own.
 *
 *   const { data: tenant } = useTenant()
 *   const [name, setName] = useDraft(tenant, t => t.name, '')
 */
import { useEffect, useRef, useState } from 'react'

export function useDraft<S, T>(
  source: S | null | undefined,
  select: (source: S) => T,
  empty: T
): [T, (value: T) => void] {
  const [draft, setDraft] = useState<T>(empty)
  // The selector is read when the source changes, never a reason to reset by itself.
  const pick = useRef(select)
  pick.current = select
  useEffect(() => {
    if (source) setDraft(pick.current(source))
  }, [source])
  return [draft, setDraft]
}
