# `@rocketflare/kit-testkit/conformance/routes/host`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/routes/host.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

What the route conformance suites (`@testkit/conformance/routes/<area>`) run against, and the rules every one of them applies.

**Functions:** [`callAs`](#callas) · [`closedHere`](#closedhere) · [`cookiesOf`](#cookiesof) · [`declared`](#declared) · [`expectAnswer`](#expectanswer) · [`expectCookies`](#expectcookies) · [`expectRefusal`](#expectrefusal) · [`expectStream`](#expectstream) · [`expectUnauthenticated`](#expectunauthenticated) · [`itRefusesApiKeys`](#itrefusesapikeys) · [`itRequiresSignIn`](#itrequiressignin) · [`once`](#once) · [`pathFor`](#pathfor) · [`required`](#required) · [`runsAheadOfRollout`](#runsaheadofrollout) · [`tenancyModeOf`](#tenancymodeof)

**Constants:** [`NO_SUCH_ID`](#no_such_id)

**Interfaces:** [`ContractCall`](#contractcall) · [`Entity`](#entity) · [`HostRequest`](#hostrequest) · [`RouteHost`](#routehost) · [`RouteOrganisation`](#routeorganisation) · [`RoutePerson`](#routeperson)

**Types:** [`Credentials`](#credentials) · [`Without`](#without)

## callAs

function.

Send `route` with `call`, as `as` (no credentials when omitted).

```ts
function callAs( host: RouteHost, route: AnyRouteContract, as: Credentials | undefined, call: ContractCall = {}, options?: { without?: Without } ): Promise<Response>
```

## closedHere

function.

The refusal `route` answers every caller in this app, by design.

```ts
async function closedHere( host: RouteHost, route: AnyRouteContract ): Promise<RouteError | null>
```

## ContractCall

interface.

What one call of a contract carries.

```ts
interface ContractCall
```

- `readonly params?: Readonly<Record<string, string>>`
- `readonly query?: Readonly<Record<string, string | number | boolean | undefined | null>>`
- `readonly body?: unknown`

## cookiesOf

function.

The cookies a response writes, by name.

```ts
function cookiesOf(res: Response): Map<string, 'set' | 'cleared'>
```

## Credentials

type.

Request headers that act as one person in one organisation (`Authorization`, a cookie…).

```ts
type Credentials = Readonly<Record<string, string>>
```

## declared

function.

The error `route` declares with `status` (and `code`).

```ts
function declared(route: AnyRouteContract, status: number, code?: string): RouteError
```

## Entity

interface.

A knowledge entity as a route names it.

```ts
interface Entity
```

- `readonly id: string`
- `readonly type: string`

## expectAnswer

function.

The success rule.

```ts
async function expectAnswer( host: RouteHost, route: AnyRouteContract, res: Response ): Promise<unknown>
```

## expectCookies

function.

The cookie rule.

```ts
function expectCookies(host: RouteHost, route: AnyRouteContract, res: Response): void
```

## expectRefusal

function.

The error rule.

```ts
async function expectRefusal(res: Response, error: RouteError): Promise<void>
```

## expectStream

function.

The stream rule (`answer: 'sse'`).

```ts
async function expectStream( host: RouteHost, route: AnyRouteContract, res: Response ): Promise<Array<{ type: string } & Record<string, unknown>>>
```

## expectUnauthenticated

function.

Refused without the credential the route takes.

```ts
async function expectUnauthenticated( host: RouteHost, route: AnyRouteContract, res: Response, when: string ): Promise<void>
```

## HostRequest

interface.

One request, as the host sends it.

```ts
interface HostRequest
```

- `readonly method: string`
- `readonly path: string` — The path with its query string.
- `readonly headers?: Credentials`
- `readonly json?: unknown` — A JSON body (sent with `Content-Type: application/json`), or raw bytes for `raw`.
- `readonly raw?: string`

## itRefusesApiKeys

function.

The `session` rule, one test.

```ts
function itRefusesApiKeys( host: RouteHost, route: AnyRouteContract, apiKey: () => Promise<Credentials>, call: () => ContractCall | Promise<ContractCall> = () => ({}) ): void
```

## itRequiresSignIn

function.

The sign-in rule, one test.

```ts
function itRequiresSignIn( host: RouteHost, route: AnyRouteContract, call: () => ContractCall | Promise<ContractCall> = () => ({}) ): void
```

## NO_SUCH_ID

const.

A uuid no row has.

```ts
const NO_SUCH_ID = '00000000-0000-4000-8000-00000000c0de'
```

## once

function.

One value per key, computed on first use.

```ts
function once<T>(make: () => Promise<T>): () => Promise<T>
```

## pathFor

function.

The path a call sends.

```ts
function pathFor(route: AnyRouteContract, call: ContractCall = {}): string
```

## required

function.

The step a host must supply for a suite, or the test fails naming it.

```ts
function required<T>(value: T | undefined, what: string): T
```

## RouteHost

interface.

What an app hands the route suites.

```ts
interface RouteHost extends Waivable
```

- `readonly name: string` — The implementation's name, in the suites' titles.
- `readonly contracts: KitContractsSlice<'agents' | 'features'> & Partial<KitContractsSlice<'roles'>>` — The app's contracts, for a contract whose schemas embed its agents or flags, and its role contracts, for its early-access cohort (runsAheadOfRollout; a host without them has none).
- `send(request: HostRequest, options?: { without?: Without }): Promise<Response>` — Send one request through the app.
- `organisation(): Promise<RouteOrganisation>` — A new organisation, with its owner and a member.
- `person?(): Promise<RoutePerson>` — A signed-in person who belongs to no organisation.
- `globalAdmin?(): Promise<Credentials>` — A global admin's browser session (the admin console takes no API key).
- `cookieName?(deployed: string): string` — The name a cookie the contracts name by its deployed name (`__Host-session`) is written under here.
- `readonly oauthProvider?: string` — A sign-in provider this deployment has configured (`google`), for the OAuth start.
- `readonly ssoRequiredEmail?: string` — An address a unit requires single sign-on for, when one does.
- `readonly seed: { /** A trace the organisation's owner can read; its id. */ trace(org: RouteOrganisation): Promise<string> /** A document of the organisation that failed to index, owned by its owner; its id. */ failedDocument(org: RouteOrganisation): Promise<string> /** A group of the organisation; its id. */ group(org: RouteOrganisation): Promise<string> /** Turn knowledge facts on (or off) for th …` — Rows the routes read, written the way the app writes them.
- `readonly agents: { readonly exclusive: { readonly key: string; readonly input: unknown } readonly batchable: { readonly key: string; readonly input: unknown } }` — Agents of the app.
- `readonly upload: { readonly target: string readonly name: string readonly contentType: string readonly text: string }` — A file an organisation member may upload, and the target that takes it.

Inherited from `Waivable` (`packages/kit-testkit/src/conformance/waivers.ts`):

- `readonly waive?: Waivers` — The cases this app has changed on purpose, each with why (this module's rules).

## RouteOrganisation

interface.

A fresh organisation, with an owner and a plain member, each able to call its routes.

```ts
interface RouteOrganisation
```

- `readonly id: string`
- `readonly owner: Credentials` — The owner's API key (an `/api` credential).
- `readonly member: Credentials` — The member's API key.
- `readonly ownerId?: string` — Each person's id.
- `readonly memberId?: string`
- `readonly sessions?: { readonly owner: Credentials; readonly member: Credentials }` — Each person's browser session (the session cookie), acting in this organisation.

## RoutePerson

interface.

A signed-in person with no organisation yet.

```ts
interface RoutePerson
```

- `readonly id: string`
- `readonly email: string`
- `readonly session: Credentials`

## runsAheadOfRollout

function.

Whether the app runs `role` ahead of rollout (`aheadOfRollout` on its role contracts).

```ts
function runsAheadOfRollout(host: RouteHost, role: string): boolean
```

## tenancyModeOf

function.

The tenancy mode the app runs in, as its own session answer states it (`tenancyMode`).

```ts
function tenancyModeOf(host: RouteHost): Promise<TenancyMode>
```

## Without

type.

What a request may be sent without (`RouteHost.send`).

```ts
type Without = 'embeddings' | 'models' | 'runs' | 'mcp' | 'integrations'
```
