# `@rocketflare/kit-testkit/fixtures/kit-name`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/kit-name.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The kit's own name, for tests asserting it never leaks into what an app shows its users (MCP server info, tool output, the settings page).

**Constants:** [`KIT_NAME`](#kit_name)

## KIT_NAME

const.

The kit's own name, for tests asserting it never leaks into what an app shows its users (MCP server info, tool output, the settings page).

```ts
const KIT_NAME = new RegExp(['rocket', 'flare'].join(''), 'i')
```
