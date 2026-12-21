# `@rocketflare/kit-sdk/secrets`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/secrets.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A tenant's credentials at rest, as a plugin stores them.

**Functions:** [`openSecret`](#opensecret) · [`sealSecret`](#sealsecret) · [`signState`](#signstate) · [`verifyState`](#verifystate)

## openSecret

function.

Decrypt what `sealSecret` produced.

```ts
async function openSecret(config: SecretsConfig, sealed: string): Promise<string>
```

## sealSecret

function.

Encrypt a credential for storage.

```ts
async function sealSecret(config: SecretsConfig, plaintext: string): Promise<string>
```

## signState

function.

Sign `payload` for `purpose`.

```ts
async function signState( config: SecretsConfig, purpose: string, payload: Record<string, unknown>, opts: { ttlSeconds?: number } = {} ): Promise<string>
```

## verifyState

function.

The payload `signState` signed for this `purpose`, or `null`.

```ts
async function verifyState<T = Record<string, unknown>>( config: SecretsConfig, purpose: string, token: string ): Promise<T | null>
```
