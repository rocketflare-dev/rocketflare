/**
 * One-way hashing for credentials at rest: session cookies, magic-link and invitation
 * tokens, API keys are all stored as SHA-256 hex of a random token, so a database read never
 * yields something usable. WebCrypto only — identical in workerd, Node and the browser bundle.
 */
import type { CoreConfig } from '../../config'
import { randomToken } from './ids'

const encoder = new TextEncoder()

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** SHA-256 of `token`, lower-case hex (64 chars). Deterministic; safe to use in a WHERE clause. */
export async function hashToken(token: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(token)))
}

/** HMAC-SHA-256 of `text`, lower-case hex: what nobody without the key can try a guess against. */
export async function keyedHash(key: CryptoKey, text: string): Promise<string> {
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(text)))
}

/** Constant-time string equality for comparing two hashes (defensive; hashes are equal-length). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/**
 * The prefix of the API keys this app issues, separator included: its slug in snake form, then
 * `_` (`my-app` → `my_app_`). Read from config, never a constant, so the code is the same in every
 * app. A key is checked by its hash, so the prefix only names keys; keys issued under another
 * prefix keep working.
 */
export function apiKeyPrefix(cfg: Pick<CoreConfig, 'APP_SLUG'>): string {
  return `${cfg.APP_SLUG.replaceAll('-', '_')}_`
}

/** Characters of the random part kept after the prefix as the key's handle in lists. */
export const API_KEY_HANDLE_CHARS = 8

export interface GeneratedApiKey {
  /** Plaintext — shown to the user ONCE, never stored. */
  key: string
  keyHash: string
  keyPrefix: string
}

/**
 * `<prefix><43 base64url chars>`; stored as `{ keyHash, keyPrefix }` (`keyPrefix` the prefix and
 * `API_KEY_HANDLE_CHARS` of the random part, `my_app_ab12cd34`), returned as `key` once.
 */
export async function generateApiKey(prefix: string): Promise<GeneratedApiKey> {
  const key = `${prefix}${randomToken(32)}`
  return {
    key,
    keyHash: await hashToken(key),
    keyPrefix: key.slice(0, prefix.length + API_KEY_HANDLE_CHARS),
  }
}
