/**
 * Verifying a Standard Webhooks request (https://www.standardwebhooks.com/), the signing scheme the
 * OIDC issuer's identity events use (`identity/idp/identity-events-router.ts`):
 *
 *   webhook-id:        the event id, the same on every retry
 *   webhook-timestamp: Unix seconds when this attempt was signed
 *   webhook-signature: `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`, space-separated
 *
 * The secret is `whsec_` and the base64 of the HMAC key. During a rotation the sender signs with the
 * old and the new secret, so a request carries two signatures and either verifies. A timestamp more
 * than five minutes from this server's clock is refused, which bounds a replay. Web Crypto only.
 *
 * It stays in kit-core because identity (here) verifies with it and a package never imports a later
 * one; `@rocketflare/kit-integrations/standard-webhooks` re-exports it for webhooks in and out.
 */

/** How far `webhook-timestamp` may be from this server's clock. */
export const WEBHOOK_TOLERANCE_S = 5 * 60

const SECRET_PREFIX = 'whsec_'

/** Base64 to bytes with `atob` (no `Buffer` in a Worker); null when it is not valid base64. */
function base64Bytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/** The `webhook-*` headers of a request, or null when one is missing. */
export function webhookHeaders(get: (name: string) => string | undefined) {
  const id = get('webhook-id')
  const timestamp = get('webhook-timestamp')
  const signature = get('webhook-signature')
  return id && timestamp && signature ? { id, timestamp, signature } : null
}

/**
 * The most `webhook-signature` entries a request may carry. A sender signs with one secret, two
 * during a rotation; a header with more is refused before any MAC is computed.
 */
export const MAX_SIGNATURE_ENTRIES = 8

/** Equal bytes, compared in time that depends only on the lengths. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

/**
 * True when the body was signed with `secret` in the last five minutes (either way of `now`). One
 * MAC is computed per call, whatever the header holds, and each `v1,` entry is compared with it in
 * constant time; a header of more than {@link MAX_SIGNATURE_ENTRIES} entries is refused.
 */
export async function verifyStandardWebhook(
  secret: string,
  headers: { id: string; timestamp: string; signature: string },
  body: string,
  now: Date = new Date()
): Promise<boolean> {
  if (!secret.startsWith(SECRET_PREFIX)) return false
  if (!/^\d+$/.test(headers.timestamp)) return false
  const entries = headers.signature.split(' ').filter(entry => entry !== '')
  if (entries.length > MAX_SIGNATURE_ENTRIES) return false
  const secretKey = base64Bytes(secret.slice(SECRET_PREFIX.length))
  if (!secretKey || secretKey.length === 0) return false
  const timestamp = Number(headers.timestamp)
  if (Math.abs(now.getTime() / 1000 - timestamp) > WEBHOOK_TOLERANCE_S) return false
  const candidates: Uint8Array[] = []
  for (const entry of entries) {
    const [version, value] = entry.split(',')
    if (version !== 'v1' || !value) continue
    const given = base64Bytes(value)
    if (given) candidates.push(given)
  }
  if (candidates.length === 0) return false
  const key = await crypto.subtle.importKey(
    'raw',
    secretKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const content = new TextEncoder().encode(`${headers.id}.${headers.timestamp}.${body}`)
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, content))
  let match = false
  // Every candidate is compared, so the time does not say which entry matched.
  for (const given of candidates) match = sameBytes(expected, given) || match
  return match
}

/** Bytes to base64 with `btoa` (no `Buffer` in a Worker). */
function bytesBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * A Promise of the `webhook-*` headers (async: the HMAC is Web Crypto's) that sign `body` with
 * `secret` (`whsec_` and the base64 of the key), as a sender writes them: the receiver's `verifyStandardWebhook` accepts them within the tolerance.
 * `id` is the delivery's id, the same on every retry; `timestamp` defaults to now.
 */
export async function signStandardWebhook(
  secret: string,
  input: { id: string; body: string; timestamp?: Date }
): Promise<{ 'webhook-id': string; 'webhook-timestamp': string; 'webhook-signature': string }> {
  if (!secret.startsWith(SECRET_PREFIX))
    throw new TypeError('A Standard Webhooks secret starts with whsec_')
  const secretKey = base64Bytes(secret.slice(SECRET_PREFIX.length))
  if (!secretKey || secretKey.length === 0)
    throw new TypeError('The secret is not base64 after whsec_')
  const timestamp = String(Math.floor((input.timestamp ?? new Date()).getTime() / 1000))
  const key = await crypto.subtle.importKey(
    'raw',
    secretKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const content = new TextEncoder().encode(`${input.id}.${timestamp}.${input.body}`)
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, content))
  return {
    'webhook-id': input.id,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${bytesBase64(mac)}`,
  }
}

/** A fresh secret in the Standard Webhooks form: `whsec_` and 32 random bytes in base64. */
export function newStandardWebhookSecret(): string {
  return `${SECRET_PREFIX}${bytesBase64(crypto.getRandomValues(new Uint8Array(32)))}`
}
