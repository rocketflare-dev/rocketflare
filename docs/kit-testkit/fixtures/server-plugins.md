# `@rocketflare/kit-testkit/fixtures/server-plugins`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/server-plugins.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Fixture server plugins for one api test file WITHOUT `vi.mock('@/plugins/server')`, so the file can share the `api` project's module registry.

**Functions:** [`withServerPlugins`](#withserverplugins)

## withServerPlugins

function.

The lists are the app's, spliced by its `tests/test-app.ts`; a fixture is any server plugin.

```ts
function withServerPlugins<P extends object>( fixtures: readonly P[], options: { replace?: boolean } = {} ): void
```
