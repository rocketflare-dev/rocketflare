# `@rocketflare/kit-testkit/conformance/units-hooks`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/units-hooks.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The `units:hooks` contract.

**Constants:** [`describeUnitHooks`](#describeunithooks)

**Interfaces:** [`UnitHooksImplementation`](#unithooksimplementation)

## describeUnitHooks

const.

```ts
const describeUnitHooks = conformance(…)
```

## UnitHooksImplementation

interface.

What an app hands the suite.

```ts
interface UnitHooksImplementation
```

- `readonly name: string`
- `units(): readonly CoreUnit[]` — The app's units, in the order the app lists them.
- `readonly db: KitDatabase` — From `setupTestDatabase()`.
- `env(): never` — The bindings and the platform the dispatchers are handed.
- `platform(): Platform`
- `config?(): CoreConfig` — The deployment's config, handed to the hooks run after a commit (`AfterCommitContext`).
- `person(): Promise<string>` — A fresh person (their id).
