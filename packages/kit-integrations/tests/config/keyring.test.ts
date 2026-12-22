/**
 * The keyring (`@rocketflare/kit-sdk/secrets`, implemented in kit-core's `keyring.ts`): a sealed
 * value names the key that sealed it, binds to its row, opens under the current or the previous
 * key, and a value sealed before the keyring ("version 0") still opens.
 */

import {
  currentKeyId,
  isSealedWithCurrentKey,
  openSecret,
  resealSecret,
  sealedKeyId,
  sealSecret,
} from '@rocketflare/kit-core/identity/providers/internal/keyring'
import {
  decrypt,
  encrypt,
} from '@rocketflare/kit-core/identity/providers/internal/oauth-encryption'
import { describe, expect, it } from 'vitest'

const OLD = 'old-key-old-key-old-key-old-key-old-key-0123'
const NEW = 'new-key-new-key-new-key-new-key-new-key-4567'
const only = (key: string) => ({ OAUTH_ENCRYPTION_KEY: key })
const rotating = { OAUTH_ENCRYPTION_KEY: NEW, OAUTH_ENCRYPTION_KEY_PREVIOUS: OLD }

describe('the keyring', () => {
  it('seals as v1.<kid>.<ciphertext>, names the key, and never holds the plaintext', async () => {
    const sealed = await sealSecret(only(OLD), 'sk-live-123')
    expect(sealed).toMatch(/^v1\.[0-9a-f]{8}\./)
    expect(sealed).not.toContain('sk-live-123')
    expect(sealedKeyId(sealed)).toBe(await currentKeyId(only(OLD)))
    expect(await openSecret(only(OLD), sealed)).toBe('sk-live-123')
    // The same value sealed twice is not the same string (a fresh IV each time).
    expect(await sealSecret(only(OLD), 'sk-live-123')).not.toBe(sealed)
  })

  it('opens a value sealed before the keyring (version 0: no prefix, no AAD) under the current key', async () => {
    const legacy = await encrypt('legacy-token', OLD)
    expect(sealedKeyId(legacy)).toBeNull()
    expect(await openSecret(only(OLD), legacy)).toBe('legacy-token')
    // An AAD asked for on a value that never had one is ignored, so existing rows keep opening.
    expect(await openSecret(only(OLD), legacy, { aad: 'row:1' })).toBe('legacy-token')
  })

  it('opens a legacy value sealed under the previous key while rotating', async () => {
    const legacy = await encrypt('legacy-token', OLD)
    expect(await openSecret(rotating, legacy)).toBe('legacy-token')
    await expect(openSecret(only(NEW), legacy)).rejects.toThrow()
  })

  it('opens under the previous key while rotating, and refuses once it is dropped', async () => {
    const underOld = await sealSecret(only(OLD), 'secret')
    expect(await openSecret(rotating, underOld)).toBe('secret')
    await expect(openSecret(only(NEW), underOld)).rejects.toMatchObject({
      code: 'encryption_key_unknown',
    })
  })

  it('binds the value to its row: another AAD, or none, does not open it', async () => {
    const sealed = await sealSecret(only(OLD), 'secret', { aad: 'integration_credentials:a' })
    expect(await openSecret(only(OLD), sealed, { aad: 'integration_credentials:a' })).toBe('secret')
    await expect(
      openSecret(only(OLD), sealed, { aad: 'integration_credentials:b' })
    ).rejects.toThrow()
    await expect(openSecret(only(OLD), sealed)).rejects.toThrow()
  })

  it('re-seals under the current key, keeps the plaintext, and leaves a current value alone', async () => {
    const aad = { aad: 'integration_credentials:a' }
    const underOld = await sealSecret(only(OLD), 'secret', aad)
    expect(await isSealedWithCurrentKey(rotating, underOld)).toBe(false)
    const next = await resealSecret(rotating, underOld, aad)
    expect(next.changed).toBe(true)
    expect(sealedKeyId(next.sealed)).toBe(await currentKeyId(rotating))
    // Now the previous key can go.
    expect(await openSecret(only(NEW), next.sealed, aad)).toBe('secret')
    const again = await resealSecret(rotating, next.sealed, aad)
    expect(again).toEqual({ sealed: next.sealed, changed: false })
  })

  it('re-sealing a legacy value gives it a kid and its AAD', async () => {
    const legacy = await encrypt('legacy-token', OLD)
    const next = await resealSecret(rotating, legacy, { aad: 'integration_credentials:a' })
    expect(next.changed).toBe(true)
    expect(sealedKeyId(next.sealed)).not.toBeNull()
    await expect(openSecret(only(NEW), next.sealed)).rejects.toThrow()
    expect(await openSecret(only(NEW), next.sealed, { aad: 'integration_credentials:a' })).toBe(
      'legacy-token'
    )
  })

  it('refuses to re-seal a current value copied under another AAD', async () => {
    const sealed = await sealSecret(only(NEW), 'secret', { aad: 'integration_credentials:a' })
    await expect(
      resealSecret(only(NEW), sealed, { aad: 'integration_credentials:b' })
    ).rejects.toThrow()
  })

  it('503 encryption_key_missing without a key, on both sides', async () => {
    await expect(sealSecret({ OAUTH_ENCRYPTION_KEY: undefined }, 'x')).rejects.toMatchObject({
      code: 'encryption_key_missing',
    })
    await expect(
      openSecret({ OAUTH_ENCRYPTION_KEY: undefined }, await sealSecret(only(OLD), 'x'))
    ).rejects.toMatchObject({ code: 'encryption_key_missing' })
  })

  it('core’s decrypt still reads what the plain encrypt wrote (the AI keys and OAuth tokens)', async () => {
    expect(await decrypt(await encrypt('t', OLD), OLD)).toBe('t')
  })
})
