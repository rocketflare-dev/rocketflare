/**
 * Reads started together and judged in the order their gates have always run. An invocation's
 * independent reads (a cap, the model resolution, a prompt, a row) start at once, so the wait is
 * the slowest of them rather than their sum; the refusal a caller sees is still the FIRST in the
 * list that failed, never whichever answered first (403 before 404, 429 before 503).
 */

type Settled<T extends readonly unknown[]> = { -readonly [K in keyof T]: Awaited<T[K]> }

/**
 * Wait for every entry, then throw the first rejection in list order, else answer every value.
 * Every entry is awaited, so a later rejection is never left unhandled.
 */
export async function inOrder<const T extends readonly unknown[]>(reads: T): Promise<Settled<T>> {
  const settled = await Promise.allSettled(reads)
  const values: unknown[] = []
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason
    values.push(result.value)
  }
  return values as Settled<T>
}

/**
 * A read started now and awaited later, maybe never (an earlier gate refused): its rejection is
 * marked handled here, and still thrown to whoever awaits it.
 */
export function started<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {})
  return promise
}
