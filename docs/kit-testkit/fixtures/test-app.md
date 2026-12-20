# `@rocketflare/kit-testkit/fixtures/test-app`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/test-app.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The app under test, as the test kit receives it.

**Functions:** [`loadTestApp`](#loadtestapp) · [`needTestApp`](#needtestapp) · [`needTestKitUi`](#needtestkitui) · [`preloadTestApp`](#preloadtestapp) · [`provideTestApp`](#providetestapp) · [`testApp`](#testapp) · [`testAppKitUi`](#testappkitui) · [`testAppUi`](#testappui)

**Interfaces:** [`TestAppOptions`](#testappoptions) · [`UiHarness`](#uiharness)

## loadTestApp

function.

The app, imported on the first call (and once per module registry).

```ts
function loadTestApp(): Promise<TestApp>
```

## needTestApp

function.

A test kit module that reads the app synchronously calls this on import.

```ts
function needTestApp(): void
```

## needTestKitUi

function.

A test kit module that renders through the app's UI assembly calls this on import.

```ts
function needTestKitUi(): void
```

## preloadTestApp

function.

For each project's setup file, as a `beforeAll`.

```ts
async function preloadTestApp(): Promise<void>
```

## provideTestApp

function.

Called by the app's `tests/test-app.ts`.

```ts
function provideTestApp(load: TestAppLoader, options: TestAppOptions = {}): void
```

## testApp

function.

The app, for a synchronous reader.

```ts
function testApp(): TestApp
```

## testAppKitUi

function.

The app's UI assembly, for a synchronous reader (`renderWithProviders`).

```ts
function testAppKitUi(): KitUi
```

## TestAppOptions

interface.

How the app registers its loader (provideTestApp).

```ts
interface TestAppOptions
```

- `readonly wanted?: () => boolean | Promise<boolean>` — Whether a module of the app's that reads the assembled app when CALLED has been imported (its plugin API, which a plugin's own test imports without any test kit module).

## testAppUi

function.

The app's UI test harness, for a synchronous reader (`@testkit/integration`'s render).

```ts
function testAppUi(): UiHarness
```

## UiHarness

interface.

The app's UI test harness, as the test kit re-exports it (`@testkit/integration`).

```ts
interface UiHarness
```

- `renderWithProviders( ui: ReactElement, options?: ProviderOptions ): { queryClient: QueryClient } & RenderResult`
- `rulesFor( role: RegisteredRole | null, isGlobalAdmin?: boolean, features?: string[], userId?: string ): SessionResponse['permissions']`
- `makeSession(overrides?: Partial<SessionResponse>): SessionResponse`
