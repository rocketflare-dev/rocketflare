# `@rocketflare/kit-testkit/setup/isolation`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/setup/isolation.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

**Functions:** [`alwaysProjectOf`](#alwaysprojectof) · [`apiTestFiles`](#apitestfiles) · [`appDomainIds`](#appdomainids) · [`collectAlwaysTier`](#collectalwaystier) · [`isMarkedFixtureAgents`](#ismarkedfixtureagents) · [`isMarkedIsolated`](#ismarkedisolated) · [`kitPackageIds`](#kitpackageids) · [`looksLikeItNeedsIsolation`](#lookslikeitneedsisolation) · [`testDirs`](#testdirs) · [`testFiles`](#testfiles) · [`uiNeedsIsolation`](#uineedsisolation)

**Constants:** [`ALWAYS_PROJECTS`](#always_projects) · [`FIXTURE_AGENTS_MARKER`](#fixture_agents_marker) · [`ISOLATE_MARKER`](#isolate_marker)

**Interfaces:** [`ProjectsConfig`](#projectsconfig)

## ALWAYS_PROJECTS

const.

The vitest projects each kind of kit check runs in, by the scaffold's names.

```ts
const ALWAYS_PROJECTS: Readonly<Record<'api' | 'config' | 'driver', readonly string[]>>
```

## alwaysProjectOf

function.

The project a kit check of `kind` runs in, by its source.

```ts
function alwaysProjectOf(kind: 'api' | 'config' | 'driver', source: string): string
```

## apiTestFiles

function.

All *.test.ts files under `dir`, relative to it, recursively, sorted.

```ts
function apiTestFiles(dir: string): string[]
```

## appDomainIds

function.

The app's own domains, as `src/app.ts` imports them (`./<id>`) — read with a pattern rather than the boundary check's parser, because this runs inside `vitest.config.ts`.

```ts
function appDomainIds(webRoot: string): string[]
```

## collectAlwaysTier

function.

Put every kit check (the always tier, `packages/kit-testkit/checks/<kind>`) the app's vitest config leaves out into the project of its kind, in place.

```ts
function collectAlwaysTier( config: ProjectsConfig, webRoot: string ): { added: Record<string, string[]> }
```

## FIXTURE_AGENTS_MARKER

const.

The `api-fixtures` project (`tests/api-fixtures-setup.ts`).

```ts
const FIXTURE_AGENTS_MARKER = '// @vitest-fixture-agents'
```

## isMarkedFixtureAgents

function.

```ts
function isMarkedFixtureAgents(source: string): boolean
```

## isMarkedIsolated

function.

```ts
function isMarkedIsolated(source: string): boolean
```

## ISOLATE_MARKER

const.

The api suite is ONE suite split across two vitest projects that differ in one thing.

```ts
const ISOLATE_MARKER = '// @vitest-isolate'
```

## kitPackageIds

function.

The kit packages and installed plugin packages whose `tests/` the projects collect, sorted by folder.

```ts
function kitPackageIds(webRoot: string): string[]
```

## looksLikeItNeedsIsolation

function.

Heuristic used only by the contract test to flag files that probably need the marker.

```ts
function looksLikeItNeedsIsolation(source: string): boolean
```

## ProjectsConfig

interface.

A vitest config's projects, as far as this reads them.

```ts
interface ProjectsConfig
```

- `test?: { projects?: Array<unknown> }`

## testDirs

function.

Where one kind of test lives.

```ts
function testDirs( webRoot: string, kind: 'api' | 'ui' | 'config' | 'driver' ): Array<{ abs: string; rel: string }>
```

## testFiles

function.

Every file under `dir` whose name matches `pattern`, relative to it, recursively, sorted.

```ts
function testFiles(dir: string, pattern: RegExp): string[]
```

## uiNeedsIsolation

function.

The ui suite is split the same way (`ui` shares a registry, `ui-isolated` does not), but a ui file is routed by the heuristic itself, the marker being only a way to opt in by hand.

```ts
function uiNeedsIsolation(source: string): boolean
```
