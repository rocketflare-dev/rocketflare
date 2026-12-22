# `@rocketflare/kit-sdk/secrets`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/secrets.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A tenant's credentials at rest, as a plugin stores them.

**Functions:** [`currentKeyId`](#currentkeyid) · [`isSealedWithCurrentKey`](#issealedwithcurrentkey) · [`openSecret`](#opensecret) · [`resealSecret`](#resealsecret) · [`sealedKeyId`](#sealedkeyid) · [`sealSecret`](#sealsecret) · [`signState`](#signstate) · [`verifyState`](#verifystate)

**Interfaces:** [`SecretOptions`](#secretoptions)

## currentKeyId

function. Declared in `packages/kit-core/src/identity/providers/internal/keyring.ts`.

The id of the key new values are sealed under (`OAUTH_ENCRYPTION_KEY`).

```ts
async function currentKeyId(config: KeyringConfig): Promise<string>
```

## isSealedWithCurrentKey

function. Declared in `packages/kit-core/src/identity/providers/internal/keyring.ts`.

Whether `sealed` is already what `sealSecret` would write now.

```ts
async function isSealedWithCurrentKey( config: KeyringConfig, sealed: string ): Promise<boolean>
```

## openSecret

function. Declared in `packages/kit-core/src/identity/providers/internal/keyring.ts`.

Decrypt what `sealSecret` produced, with the current key or the previous one.

```ts
async function openSecret( config: KeyringConfig, sealed: string, options: SecretOptions = {} ): Promise<string>
```

## resealSecret

function. Declared in `packages/kit-core/src/identity/providers/internal/keyring.ts`.

`sealed` opened and sealed again under the current key, bound to `options.aad`; `changed` is false (and `sealed` the same string) when it already was under the current key.

```ts
async function resealSecret( config: KeyringConfig, sealed: string, options: SecretOptions = {} ): Promise<{ sealed: string; changed: boolean }>
```

## sealedKeyId

function. Declared in `packages/kit-core/src/identity/providers/internal/keyring.ts`.

The key id a sealed value names, or `null` for a value sealed before the keyring (version 0).

```ts
function sealedKeyId(sealed: string): string | null
```

## sealSecret

function. Declared in `packages/kit-core/src/identity/providers/internal/keyring.ts`.

Encrypt a credential for storage.

```ts
async function sealSecret( config: KeyringConfig, plaintext: string, options: SecretOptions = {} ): Promise<string>
```

## SecretOptions

interface. Declared in `packages/kit-core/src/identity/providers/internal/keyring.ts`.

Options of a seal or an open.

```ts
interface SecretOptions
```

- `readonly aad?: string` — A string identifying where the value lives (`integration_credentials:<row id>`).

## signState

function. Declared in `packages/kit-core/src/identity/providers/internal/signed-state.ts`.

Sign `payload` for `purpose`.

```ts
async function signState( config: SecretsConfig, purpose: string, payload: Record<string, unknown>, opts: { ttlSeconds?: number } = {} ): Promise<string>
```

## verifyState

function. Declared in `packages/kit-core/src/identity/providers/internal/signed-state.ts`.

The payload `signState` signed for this `purpose`, or `null`.

```ts
async function verifyState<T = Record<string, unknown>>( config: SecretsConfig, purpose: string, token: string ): Promise<T | null>
```
