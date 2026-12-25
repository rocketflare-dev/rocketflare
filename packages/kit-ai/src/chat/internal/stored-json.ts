/** A value as `jsonb` holds it, and its digest: what is stored, compared and shown are one value. */
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'

export function asStoredJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null)) ?? null
}

/** `sha256:<hex>` over the canonical JSON: equal values, equal digests. */
export async function jsonDigest(value: unknown): Promise<string> {
  return `sha256:${await hashToken(stableStringify(asStoredJson(value)))}`
}
