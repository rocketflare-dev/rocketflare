# `@rocketflare/kit-testkit/conformance/platform/storage`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/storage.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the storage capability (`Platform.storage`, `Platform.bucket()`, a `StorageService`).

**Constants:** [`describeStorage`](#describestorage)

**Interfaces:** [`StorageBuckets`](#storagebuckets) · [`StorageImplementation`](#storageimplementation)

## describeStorage

const.

```ts
const describeStorage = conformance(…)
```

## StorageBuckets

interface.

The named stores a runtime's `bucket()` answers (kit-only).

```ts
interface StorageBuckets
```

- `bucket(binding: string): StorageService | null`
- `readonly bound: readonly [string, string]` — Two names bound to two stores.
- `readonly unbound: string` — A name bound to nothing.

## StorageImplementation

interface.

What a runtime hands the storage suite.

```ts
interface StorageImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(): StorageService` — A fresh, empty store.
- `createSigning?(): StorageService` — A fresh, empty store that presigns `PUT`s; absent when this runtime cannot sign.
- `createBuckets?(): StorageBuckets` — A fresh platform's named stores; absent when this runtime has no `bucket()`.
