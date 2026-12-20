# `@rocketflare/kit-sdk/domain`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/domain.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`defineDomain` — how an app domain declares its server half (docs/CONCEPTS.md §20).

**Functions:** [`defineDomain`](#definedomain) · [`defineDomainUi`](#definedomainui) · [`domainIdProblem`](#domainidproblem)

## defineDomain

function.

```ts
function defineDomain<const S extends SharedPlugin>( definition: DomainDefinition<S> ): ServerDomain<S>
```

## defineDomainUi

function.

The UI half.

```ts
function defineDomainUi< const S extends SharedPlugin, const Q extends Readonly<Record<string, unknown>> | undefined = undefined, >(definition: DomainUiDefinition<S> & { readonly queryKeys?: Q }): DefinedUiDomain<S, Q>
```

## domainIdProblem

function.

`null` when `id` may name a domain, else why not.

```ts
function domainIdProblem(id: string, sharedId: string): string | null
```
