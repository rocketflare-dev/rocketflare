/**
 * A tenant's credentials at rest, as a plugin stores them.
 *
 * The same AES-256-GCM core uses for OAuth tokens and `ai_configs.api_key_enc`, keyed by
 * `OAUTH_ENCRYPTION_KEY` — so a copy that rotates that key rotates every sealed value with it, and
 * a plugin never ships crypto of its own. The rules are core's:
 *
 * - **Store the sealed string, in a `*_enc` column.** Never the plaintext, not even briefly.
 * - **Never return it.** A route answers `hasCredential: row.keyEnc !== null`, and the browser
 *   learns nothing more; to change a key the reader supplies a new one.
 * - **Open it at the last moment**, where the outbound call is made — a tool's handler, not the
 *   `tools` builder that runs on every turn whether or not the tool is called.
 *
 * No `OAUTH_ENCRYPTION_KEY` → 503 `encryption_key_missing`, on both sides. There is no plaintext
 * fallback, deliberately.
 *
 * **The keyring.** A value sealed now is `v1.<kid>.<base64>`: `kid` names the key that sealed it
 * (8 hex characters, one-way). `openSecret` opens it with `OAUTH_ENCRYPTION_KEY` or, while a
 * rotation is in progress, `OAUTH_ENCRYPTION_KEY_PREVIOUS`, whichever the `kid` names. **Pass `aad`**
 * (the row's table and id) wherever the value lives in a row: it is authenticated with the value,
 * so a ciphertext copied into another row stops opening. A value sealed before the keyring is
 * unprefixed base64, "version 0": it has no `kid` and no `aad`, and still opens under either key;
 * `resealSecret` upgrades it. To rotate: set the new key, move the old to
 * `OAUTH_ENCRYPTION_KEY_PREVIOUS`, let the rotation job (`kit:integrations`) re-seal its rows and
 * re-seal your own with `resealSecret`, then drop the previous key.
 */

export {
  currentKeyId,
  isSealedWithCurrentKey,
  openSecret,
  resealSecret,
  type SecretOptions,
  sealedKeyId,
  sealSecret,
} from '@rocketflare/kit-core/identity/providers/internal/keyring'

// ---- Signed state ------------------------------------------------------------------------------

/**
 * A short-lived, tamper-evident token a plugin hands to a third party and gets back — the `state`
 * of an admin-consent round-trip, a webhook's per-subscription secret.
 *
 * Why not a cookie, as the core login does: a consent redirect may come back in a different
 * browser from the one that started it (an admin forwarded the link), and a webhook has no browser
 * at all. So the binding (`tenantId`, `userId`, whatever the plugin needs) travels IN the token,
 * and the signature is what makes it trustworthy. It is signed, NOT encrypted — never put a
 * secret in `payload`; the third party can read it.
 *
 * - `purpose` is part of the signed body and checked on the way back, so a token minted for one
 *   flow (`m365:consent`) can never be replayed into another (`m365:webhook`).
 * - Expiry is absolute (`ttlSeconds`, default 10 minutes, the same as the login flow's cookie).
 * - `verifyState` answers `null` for EVERY failure — bad signature, wrong purpose, expired,
 *   malformed — so a route cannot leak which one to a caller probing it. Log it if you need to.
 *
 * The HMAC key is HKDF-derived from `OAUTH_ENCRYPTION_KEY`, never the AES key itself: one secret,
 * two keys that cannot be confused. Rotating it invalidates every token in flight, which at a ten
 * minute lifetime is the right price.
 */

export {
  signState,
  verifyState,
} from '@rocketflare/kit-core/identity/providers/internal/signed-state'
