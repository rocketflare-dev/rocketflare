/**
 * What just worked, shown on the control itself for a moment ("Copied", "Sent") and then cleared:
 * toasts are for errors only. `show(value)` sets it and (re)starts the timer; `clear()` drops it at
 * once (closing a dialog).
 *
 *   const [copied, showCopied] = useFlash<true>()
 *   <button onClick={async () => { await copyText(url); showCopied(true) }}>
 *     {copied ? 'Copied' : 'Copy'}
 *   </button>
 */
import { useEffect, useState } from 'react'

export const FLASH_MS = 2000

export function useFlash<T>(ms = FLASH_MS): [T | null, (value: T) => void, () => void] {
  const [value, setValue] = useState<T | null>(null)
  useEffect(() => {
    if (value === null) return
    const t = setTimeout(() => setValue(null), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return [value, setValue, () => setValue(null)]
}
