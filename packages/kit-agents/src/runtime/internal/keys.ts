/**
 * Key safety for the run's records. Every keyed primitive — `ctx.once`, the tool loop's journal —
 * finds an earlier attempt's work by its key, so the one bug it cannot survive is two DIFFERENT
 * calls sharing a key in the same attempt: the second silently gets the first one's result.
 *
 *   for (const q of queries) await ctx.once('search', () => search(q))   // three times query 1
 *
 * Two rules close it. `ctx.once(label, fn, { inputs })` keys on the label plus a hash of `inputs`,
 * so the loop above, written with `{ inputs: q }`, is three keys. And a key used twice in one
 * attempt throws {@link EffectKeyConflictError} rather than answering from the record — across
 * attempts, the same key is exactly how a retry finds its result.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'

/** A keyed call reused a key already used by another call in this attempt. Never retried. */
export class EffectKeyConflictError extends Error {
  readonly code = ERROR_CODES.agentEffectKeyConflict
  constructor(
    readonly primitive: 'once' | 'tool loop',
    readonly key: string
  ) {
    super(
      primitive === 'once'
        ? `ctx.once("${key}") was called twice in one attempt. Give each call its own key, or pass { inputs } so the key carries what differs between them.`
        : `Two tool loops used the journal key "${key}" in one attempt. Pass each runToolLoop its own key.`
    )
    this.name = 'EffectKeyConflictError'
  }
}

/**
 * The recorded key for `ctx.once(label, fn, { inputs })`: the label alone without `inputs`, else
 * `label#<hash>` over the inputs as jsonb would store them (key order fixed, `undefined` dropped).
 */
export async function effectKey(label: string, inputs?: unknown): Promise<string> {
  if (inputs === undefined) return label
  const canonical = stableStringify(JSON.parse(JSON.stringify(inputs ?? null)))
  return `${label}#${(await hashToken(canonical)).slice(0, 12)}`
}

/**
 * One attempt's set of used keys. `claim(key)` returns the key to record under and throws on the
 * second use — unless `orderDerived` (a `pinned` agent), where the n-th use of a key is `key@n`:
 * keys from ORDER, sound only because a pinned run never meets other code (`onVersionChange` is
 * `fail`). The first use is the bare key either way, so pinning an agent moves no existing record.
 */
export function attemptKeys(
  primitive: EffectKeyConflictError['primitive'],
  options: { orderDerived?: boolean } = {}
) {
  const used = new Map<string, number>()
  return {
    claim(key: string): string {
      const seen = used.get(key) ?? 0
      if (seen > 0 && !options.orderDerived) throw new EffectKeyConflictError(primitive, key)
      used.set(key, seen + 1)
      return seen === 0 ? key : `${key}@${seen + 1}`
    },
  }
}
