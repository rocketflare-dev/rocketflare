/**
 * Deleting a group or a group type, in two steps when it still controls access: `ask(row)` opens
 * the confirm; `confirm()` deletes; a `group_in_use` 409 keeps the confirm open with the counts
 * (`inUse`, so it can say what would narrow and offer "Delete anyway"), and the next `confirm()`
 * sends `force`. Any other error, or success, closes it; `cancel()` closes it too.
 */
import { useState } from 'react'
import { type GroupInUse, groupInUseFrom } from '../display/group-in-use'

interface DeleteMutation {
  mutate: (
    input: { id: string; force?: boolean },
    options: { onSuccess: () => void; onError: (err: unknown) => void }
  ) => void
}

export interface InUseDelete<T> {
  /** The row the confirm is about, or null when it is closed. */
  deleting: T | null
  /** The counts the last refusal named, or null before one. */
  inUse: GroupInUse | null
  ask: (row: T) => void
  cancel: () => void
  confirm: () => void
}

export function useInUseDelete<T extends { id: string }>(remove: DeleteMutation): InUseDelete<T> {
  const [deleting, setDeleting] = useState<T | null>(null)
  const [inUse, setInUse] = useState<GroupInUse | null>(null)
  return {
    deleting,
    inUse,
    ask: row => {
      setInUse(null)
      setDeleting(row)
    },
    cancel: () => {
      setDeleting(null)
      setInUse(null)
    },
    confirm: () => {
      if (!deleting) return
      remove.mutate(
        { id: deleting.id, force: inUse !== null },
        {
          onSuccess: () => {
            setDeleting(null)
            setInUse(null)
          },
          onError: err => {
            const found = groupInUseFrom(err)
            if (found) setInUse(found)
            else setDeleting(null)
          },
        }
      )
    },
  }
}
