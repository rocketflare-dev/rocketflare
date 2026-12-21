# `@rocketflare/kit-testkit/fixtures/cli`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/cli.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Testing a CLI command in-process, as kit-cli tests its own.

**Functions:** [`commandTestContext`](#commandtestcontext) · [`jsonResponse`](#jsonresponse) · [`mockFetch`](#mockfetch)

**Constants:** [`TEST_CLI_NAMES`](#test_cli_names)

**Interfaces:** [`CommandTestOptions`](#commandtestoptions)

**Types:** [`FetchLike`](#fetchlike) · [`Route`](#route)

## commandTestContext

function.

A context for running one command in-process, with what it fetched, printed and logged.

```ts
async function commandTestContext(options: CommandTestOptions)
```

## CommandTestOptions

interface.

```ts
interface CommandTestOptions
```

- `contracts?: KitContracts` — The app's contracts (`@rocketflare/shared/contracts`), as the entry hands them.
- `routes?: Record<string, Route>` — What the server answers, by pathname.
- `json?: boolean` — `--json`
- `loggedIn?: boolean` — Logged in with a key (the default), or not.
- `serverUrl?: string`
- `names?: CliNames`
  - `readonly bin: string` — The command a person types, and the `package.json` `bin` key (`my-app`).
  - `readonly envPrefix: string` — The prefix of every environment variable the CLI reads (`MY_APP` → `MY_APP_API_KEY`).
  - `readonly configDir: string` — The config directory under `$HOME` (`.my-app` → `~/.my-app/config.json`).
  - `readonly apiKeyPrefix: string` — The prefix of the server's API keys (`my_app_`).
  - `readonly version: string` — The app's CLI version (its `package.json` `version`).

## FetchLike

type. Declared in `packages/kit-cli/src/api.ts`.

```ts
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
```

## jsonResponse

function.

A JSON response, as the server sends one.

```ts
function jsonResponse(body: unknown, status = 200): Response
```

## mockFetch

function.

A fetch answering by pathname, recording every call; an unknown path answers 404.

```ts
function mockFetch(routes: Record<string, Route>)
```

## Route

type.

One route's answer, from the request's URL and init.

```ts
type Route = (url: URL, init: RequestInit) => Response | Promise<Response>
```

## TEST_CLI_NAMES

const.

The names a test context runs under when the test gives none.

```ts
const TEST_CLI_NAMES: CliNames
```
