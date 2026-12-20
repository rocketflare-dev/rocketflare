# `@rocketflare/kit-testkit/setup/setup`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/setup/setup.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Global test setup — runs once per vitest project before the api suites.

**Functions:** [`default`](#default)

## default

function.

```ts
async function setup(context: { provide: <K extends 'seed'>(key: K, value: TestSeed) => void })
```
