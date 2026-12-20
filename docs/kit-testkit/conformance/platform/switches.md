# `@rocketflare/kit-testkit/conformance/platform/switches`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/switches.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the public-site switches (`Platform.publicSiteSwitches`, a `PublicSiteSwitches`, kit-only).

**Constants:** [`describeSwitches`](#describeswitches)

**Interfaces:** [`SwitchesImplementation`](#switchesimplementation) · [`SwitchesInstance`](#switchesinstance)

## describeSwitches

const.

```ts
const describeSwitches = conformance(…)
```

## SwitchesImplementation

interface.

What a runtime hands the switches suite.

```ts
interface SwitchesImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(): SwitchesInstance`

## SwitchesInstance

interface.

A fresh, empty store of switches, and the clock it reads.

```ts
interface SwitchesInstance
```

- `readonly switches: PublicSiteSwitches`
  - `read(unitId: string): Promise<string | null>` — The unit's current value, or null when it was never switched.
  - `write(unitId: string, value: string): Promise<void>`
- `advance(ms: number): void` — Move the store's clock forward by `ms`.
