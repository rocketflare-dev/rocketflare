/**
 * The keyring over `./oauth-encryption.ts`: sealed values that name their key, bind to their row,
 * and survive a key rotation. `@rocketflare/kit-sdk/secrets` re-exports it for plugins; the
 * integrations package seals its credentials through it. Its rules are documented there.
 *
 * A value sealed now is `v1.<kid>.<base64>`. A value sealed before the keyring is unprefixed
 * base64, "version 0": no `kid`, no AAD, and it opens under the current or the previous key.
 */
import type { CoreConfig } from '../../../config'
import { ServiceUnavailableError } from '../../../http/errors'
import { decrypt, encrypt, keyIdOf } from './oauth-encryption'

/**
 * What sealing reads: the keys, so any config that carries them will do (the previous key is
 * optional, so a config that predates the keyring still fits).
 */
export type KeyringConfig = Pick<CoreConfig, 'OAUTH_ENCRYPTION_KEY'> &
  Partial<Pick<CoreConfig, 'OAUTH_ENCRYPTION_KEY_PREVIOUS'>>

/** Options of a seal or an open: the additional authenticated data to bind the value to. */
export interface SecretOptions {
  /** A string identifying where the value lives (`integration_credentials:<row id>`). */
  readonly aad?: string
}

export function encryptionKey(config: KeyringConfig): string {
  if (!config.OAUTH_ENCRYPTION_KEY) {
    throw new ServiceUnavailableError(
      'OAUTH_ENCRYPTION_KEY is not configured; credentials cannot be stored or read',
      'encryption_key_missing'
    )
  }
  return config.OAUTH_ENCRYPTION_KEY
}

const SEALED_PREFIX = 'v1.'

/** The key id a sealed value names, or `null` for a value sealed before the keyring (version 0). */
export function sealedKeyId(sealed: string): string | null {
  if (!sealed.startsWith(SEALED_PREFIX)) return null
  const kid = sealed.slice(SEALED_PREFIX.length).split('.')[0]
  return kid ? kid : null
}

/** The id of the key new values are sealed under (`OAUTH_ENCRYPTION_KEY`). */
export async function currentKeyId(config: KeyringConfig): Promise<string> {
  return keyIdOf(encryptionKey(config))
}

/**
 * Encrypt a credential for storage. The output is opaque text (`v1.<kid>.<base64>`); keep it in a
 * `*_enc` column.
 */
export async function sealSecret(
  config: KeyringConfig,
  plaintext: string,
  options: SecretOptions = {}
): Promise<string> {
  const key = encryptionKey(config)
  return `${SEALED_PREFIX}${await keyIdOf(key)}.${await encrypt(plaintext, key, options.aad)}`
}

/**
 * Decrypt what `sealSecret` produced, with the current key or the previous one. Throws on a value
 * sealed under a key neither is, or with other `aad` than it was sealed with. A value sealed
 * before the keyring opens without `aad`, under either key.
 */
export async function openSecret(
  config: KeyringConfig,
  sealed: string,
  options: SecretOptions = {}
): Promise<string> {
  const current = encryptionKey(config)
  const previous = config.OAUTH_ENCRYPTION_KEY_PREVIOUS
  const kid = sealedKeyId(sealed)
  if (kid === null) {
    // Version 0: no prefix, no `aad`; whichever configured key it was sealed under opens it.
    try {
      return await decrypt(sealed, current)
    } catch (error) {
      if (!previous) throw error
      return decrypt(sealed, previous)
    }
  }
  const body = sealed.slice(SEALED_PREFIX.length + kid.length + 1)
  for (const key of previous ? [current, previous] : [current]) {
    if ((await keyIdOf(key)) === kid) return decrypt(body, key, options.aad)
  }
  throw new ServiceUnavailableError(
    `a sealed value names key ${kid}, which is neither OAUTH_ENCRYPTION_KEY nor OAUTH_ENCRYPTION_KEY_PREVIOUS`,
    'encryption_key_unknown'
  )
}

/**
 * Whether `sealed` is already what `sealSecret` would write now: under the current key, with the
 * keyring's prefix. The test a rotation job selects rows by.
 */
export async function isSealedWithCurrentKey(
  config: KeyringConfig,
  sealed: string
): Promise<boolean> {
  return sealedKeyId(sealed) === (await currentKeyId(config))
}

/**
 * `sealed` opened and sealed again under the current key, bound to `options.aad`; `changed` is false
 * (and `sealed` the same string) when it already was under the current key. A legacy value
 * (version 0) always changes: that is how it gains a `kid` and its `aad`. Throws where `openSecret`
 * does.
 */
export async function resealSecret(
  config: KeyringConfig,
  sealed: string,
  options: SecretOptions = {}
): Promise<{ sealed: string; changed: boolean }> {
  if (await isSealedWithCurrentKey(config, sealed)) {
    // Prove it still opens with this `aad`: a value copied from another row must not pass.
    await openSecret(config, sealed, options)
    return { sealed, changed: false }
  }
  const plaintext = await openSecret(config, sealed, options)
  return { sealed: await sealSecret(config, plaintext, options), changed: true }
}
