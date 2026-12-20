# `@rocketflare/kit-testkit/fixtures/theme`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/theme.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The kit's colour rules, for an app's own theme tests.

**Functions:** [`checkPair`](#checkpair) · [`checkTheme`](#checktheme) · [`contrastPairs`](#contrastpairs) · [`declarations`](#declarations) · [`parseColour`](#parsecolour) · [`resolveToken`](#resolvetoken) · [`stripComments`](#stripcomments) · [`themeTokens`](#themetokens) · [`themeTokensByName`](#themetokensbyname)

**Constants:** [`EQUAL_TOKENS`](#equal_tokens) · [`KIT_TOKENS`](#kit_tokens)

## checkPair

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function checkPair( tokens: Record<string, string>, fg: string, bg: string, floor: number, root?: Record<string, string> ): PairResult
```

## checkTheme

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function checkTheme( tokens: Record<string, string>, root?: Record<string, string> ): { pairs: PairResult[] equal: EqualResult[] failures: number }
```

## contrastPairs

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function contrastPairs(): Array<[string, string, number]>
```

## declarations

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function declarations(body: string): Record<string, string>
```

## EQUAL_TOKENS

const. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
const EQUAL_TOKENS: Array<[string, string]>
```

## KIT_TOKENS

const. Declared in `packages/kit-ui/src/styles/internal/tokens.ts`.

The theme tokens the kit's UI reads, each with the fallback it takes when the app's theme does not declare it.

```ts
const KIT_TOKENS: Readonly<Record<`--${string}`, string>>
```

## parseColour

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function parseColour(value: string): Rgb | null
```

## resolveToken

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function resolveToken( name: string, tokens: Record<string, string>, root?: Record<string, string> ): { value: string; error?: undefined } | { value?: undefined; error: string }
```

## stripComments

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function stripComments(css: string): string
```

## themeTokens

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function themeTokens(css: string): Record<ThemeKind, Theme>
```

## themeTokensByName

function. Declared in `packages/kit-tools/src/design/internal/contrast.d.mts`.

```ts
function themeTokensByName(css: string, names: readonly string[]): Record<string, Theme>
```
