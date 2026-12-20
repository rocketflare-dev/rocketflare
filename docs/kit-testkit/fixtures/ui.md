# `@rocketflare/kit-testkit/fixtures/ui`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/ui.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The UI fixtures that need no app.

**Functions:** [`createTestQueryClient`](#createtestqueryclient) · [`errorResponse`](#errorresponse) · [`fakeRealtimeSocket`](#fakerealtimesocket) · [`jsonResponse`](#jsonresponse) · [`makeAgentRun`](#makeagentrun) · [`makeTenant`](#maketenant) · [`makeUploadTicket`](#makeuploadticket) · [`makeUser`](#makeuser) · [`markAppStale`](#markappstale) · [`paged`](#paged) · [`requestBody`](#requestbody) · [`resetAppVersion`](#resetappversion) · [`resetKitUiState`](#resetkituistate) · [`sessionPermissions`](#sessionpermissions) · [`stubFetch`](#stubfetch) · [`stubHealthFetch`](#stubhealthfetch) · [`stubSessionFetch`](#stubsessionfetch)

**Constants:** [`IDS`](#ids) · [`notFoundResponse`](#notfoundresponse) · [`unauthorizedResponse`](#unauthorizedresponse)

**Interfaces:** [`ProviderOptions`](#provideroptions) · [`SessionPermissionsOptions`](#sessionpermissionsoptions)

**Types:** [`FetchLike`](#fetchlike) · [`RouteTable`](#routetable)

## createTestQueryClient

function.

A fresh client with retries off so failing queries settle immediately.

```ts
function createTestQueryClient()
```

## errorResponse

function.

```ts
function errorResponse(status: number, error = 'Error', code?: string)
```

## fakeRealtimeSocket

function.

Hand the kit's realtime client a socket of the test's own (`factory`, called with the URL it would open) in place of the browser's `WebSocket`, for a page that subscribes to live updates.

```ts
async function fakeRealtimeSocket(factory: (url: string) => WebSocket): Promise<() => void>
```

## FetchLike

type.

```ts
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
```

## IDS

const.

```ts
const IDS = { … }
```

## jsonResponse

function.

JSON `Response` helper for `vi.stubGlobal('fetch', …)`.

```ts
function jsonResponse(body: unknown, status = 200)
```

## makeAgentRun

function.

An agent run as `GET /api/agents/runs/:id` answers it (`useAgentRun`'s data).

```ts
function makeAgentRun(overrides: Partial<AgentRunWithEvents> = {}): AgentRunWithEvents
```

## makeTenant

function.

```ts
function makeTenant(overrides: Partial<TenantSummary> = {}): TenantSummary
```

## makeUploadTicket

function.

An upload ticket as `POST /api/uploads` answers it (what `api.upload` reads before the `PUT`), parsed through the schema its route contract answers.

```ts
function makeUploadTicket( overrides: Partial<CreateUploadResponse> = {} ): CreateUploadResponse
```

## makeUser

function.

```ts
function makeUser(overrides: Partial<User> = {}): User
```

## markAppStale

function.

Mark this tab stale, as when the server answers with a newer build than the one the tab loaded (kit-ui's `api/app-version`, `docs/CONCEPTS.md` §7 "Deploy skew").

```ts
async function markAppStale(serverBuild = 'test-newer-build'): Promise<void>
```

## notFoundResponse

const.

```ts
const notFoundResponse = () => …
```

## paged

function.

`{ items, pagination }` for a one-page list response.

```ts
function paged<T>(items: T[], pageSize = 25)
```

## ProviderOptions

interface.

The options of the harness's render (`renderWithProviders`).

```ts
interface ProviderOptions extends Omit<RenderOptions, 'wrapper'>
```

- `route?: string` — Initial router location (default `/`)
- `queryClient?: QueryClient` — Supply your own client to assert on the cache
- `session?: SessionResponse | null` — `SessionResponse` → signed in (seeded + fetch-stubbed); `null` → `/auth/session` answers 401; omitted → the auth stack is mounted and fetch is left exactly as the test stubbed it; with no stub at all, `/auth/session` answers 401 as for `null` and anything else 404.
- `kitUi?: KitUi` — The UI assembly to mount; default the app's (`ui/kit.ts`).
  - `readonly units: U` — Every unit's UI half, each door gated by the unit's domain (`gateUnit`).
  - `readonly nav: NavConfig` — The app's nav with every unit's groups spliced in (`composeNav`).
  - `readonly appNav: NavConfig` — The app's nav as handed in, before the units' groups.
  - `readonly quickLinks: readonly QuickLink[]`
  - `readonly settings: KitSettings`
  - `readonly brand: KitBrand`
  - `readonly devAccounts: readonly DevAccount[]` — The seeded development accounts (`brandDevAccounts(brand)`).
  - `readonly queryKeys: Q` — The kit's query families, the app's and every unit's, merged once (`mergeQueryKeys`).
  - `readonly contracts: UiContracts` — The closed agent, feature and realtime sets the app's units open; `useContracts()` reads.
  - `readonly navBadges: Readonly<Record<string, NavBadgeSource>>` — Every nav badge source, the app's and each unit's (gated by its domain).
  - `readonly userMenu: readonly UserMenuLink[]` — The account menu's extra links, the app's then each unit's (gated by its domain).
  - `readonly notificationLinks: NotificationLinks` — Every unit's `notificationLinks`, merged.
  - `readonly themes: readonly KitTheme[]` — The app's themes (`KIT_THEMES` when it hands none).
  - `readonly shell: Readonly<Required<KitShell>>` — The shell's layout, every field filled (`KIT_SHELL` under the app's `shell`).

## requestBody

function.

Body of the JSON request made to `"METHOD /path"`, or undefined if never called.

```ts
function requestBody(fetchMock: ReturnType<typeof vi.fn<FetchLike>>, key: string)
```

## resetAppVersion

function.

Put the tab's build state back as a fresh page has it.

```ts
async function resetAppVersion(): Promise<void>
```

## resetKitUiState

function.

Put the kit UI's module-level state back as a fresh page has it.

```ts
async function resetKitUiState(): Promise<void>
```

## RouteTable

type.

`{ 'GET /api/members': handler }`; the method defaults to GET when omitted from the key.

```ts
type RouteTable = Record< string, Response | unknown | ((init: RequestInit | undefined, url: URL) => Response | unknown) >
```

## sessionPermissions

function.

The packed permissions a session carries (`SessionResponse['permissions']`) for one person in the test tenant (IDS`.tenant`).

```ts
function sessionPermissions( units: readonly CoreUnit[], { role, isGlobalAdmin = false, features = [], userId = IDS.user }: SessionPermissionsOptions ): SessionResponse['permissions']
```

## SessionPermissionsOptions

interface.

What sessionPermissions packs.

```ts
interface SessionPermissionsOptions
```

- `role: RegisteredRole | null` — The tenant role; `null` for a person with no tenant.
- `isGlobalAdmin?: boolean`
- `features?: string[]` — The feature flags on for the session.
- `userId?: string` — Default IDS`.user`.

## stubFetch

function.

Stub `fetch` from a route table.

```ts
function stubFetch(routes: RouteTable = {})
```

## stubHealthFetch

function.

Stub `fetch` so `/api/health` answers with the given app info; everything else 404s.

```ts
function stubHealthFetch(info: Record<string, unknown> = {})
```

## stubSessionFetch

function.

Layer a `/auth/session` answer over whatever `fetch` the test already installed.

```ts
function stubSessionFetch(session: SessionResponse | null)
```

## unauthorizedResponse

const.

```ts
const unauthorizedResponse = () => …
```
