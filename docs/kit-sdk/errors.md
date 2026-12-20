# `@rocketflare/kit-sdk/errors`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/errors.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The host's HTTP error classes, for code a plugin runs outside a route — a tool handler, a job, an agent step — where there is no `RequestCtx` and so no `ctx.notFound()` / `ctx.forbidden()`.

**Functions:** [`isApiError`](#isapierror)

**Classes:** [`ApiError`](#apierror) · [`BadRequestError`](#badrequesterror) · [`ConflictError`](#conflicterror) · [`ForbiddenError`](#forbiddenerror) · [`NotFoundError`](#notfounderror) · [`RateLimitedError`](#ratelimitederror) · [`ServiceUnavailableError`](#serviceunavailableerror) · [`UnauthorizedError`](#unauthorizederror)

## ApiError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class ApiError extends Error
```

- `constructor( public readonly statusCode: number, message: string, public readonly code?: ErrorCode | (string & {}), public readonly details?: unknown )`
- `toJSON(): ApiErrorBody`

## BadRequestError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class BadRequestError extends ApiError
```

- `constructor(message = 'Bad request', code?: string, details?: unknown)`

## ConflictError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class ConflictError extends ApiError
```

- `constructor(message = 'Conflict', code: string = ERROR_CODES.conflict, details?: unknown)`

## ForbiddenError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class ForbiddenError extends ApiError
```

- `constructor(message = 'Forbidden', code: string = ERROR_CODES.forbidden, details?: unknown)`

## isApiError

function. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
function isApiError(error: unknown): error is ApiError
```

## NotFoundError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class NotFoundError extends ApiError
```

- `constructor(message = 'Not found', code: string = ERROR_CODES.notFound, details?: unknown)`

## RateLimitedError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class RateLimitedError extends ApiError
```

- `constructor( message = 'Too many requests', public readonly retryAfterSeconds?: number )`

## ServiceUnavailableError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class ServiceUnavailableError extends ApiError
```

- `constructor(message = 'Service unavailable', code?: string)`

## UnauthorizedError

class. Declared in `packages/kit-core/src/http/errors.ts`.

```ts
class UnauthorizedError extends ApiError
```

- `constructor( message = 'Unauthorized', code: string = ERROR_CODES.unauthorized, details?: unknown )`
