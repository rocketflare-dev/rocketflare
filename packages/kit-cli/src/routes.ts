/**
 * Calling a route through its contract (kit-contracts' `routes/<area>`): the method and the
 * path come from the contract, the holes are filled and encoded by `pathOf`, the query and body are
 * typed by its schemas, and the answer is parsed with its response schema, resolved against the
 * app's contracts when it embeds a closed set. A command never writes a path: the contract is the
 * one place it exists, and the conformance suite holds the app's route to it.
 *
 * The request goes through the client (`api.ts`), so the error envelope, the exit codes and the
 * messages are the client's, unchanged. The body and query are not validated here: the route
 * validates them, and its 400 envelope is the one refusal a caller sees.
 */
import {
  type AnyRouteContract,
  type ContractsArg,
  type PathArgs,
  type PathParamNames,
  type PathParams,
  pathOf,
  type RouteBody,
  type RouteQuery,
  type RouteResponse,
  type RouteSlice,
  responseSchemaOf,
} from '@rocketflare/kit-contracts/routes/contract'
import type { z } from 'zod'
import type { ApiClient, ApiResponse, QueryValue } from './api'

/** What a call of `C` takes: the path's holes, its query, its body and the contracts it needs. */
export type RouteCall<C extends AnyRouteContract> = ([PathParamNames<C['path']>] extends [never]
  ? { params?: undefined }
  : { params: PathParams<C['path']> }) &
  (RouteQuery<C> extends undefined ? { query?: undefined } : { query?: RouteQuery<C> }) &
  (RouteBody<C> extends undefined ? { body?: undefined } : { body: RouteBody<C> }) &
  (RouteSlice<C> extends undefined ? { contracts?: undefined } : { contracts: RouteSlice<C> })

/** The path a call of `route` sends. */
export function routePath<C extends AnyRouteContract>(route: C, call: RouteCall<C>): string {
  const args = (call.params === undefined ? [] : [call.params]) as PathArgs<C['path']>
  return pathOf(route, ...args)
}

/**
 * Send `route` and parse its JSON answer with the contract's response schema (a 204's is not read). `schema` replaces
 * it only with a view DERIVED from it (`.partial()`, where a caller reads a few fields and wants a
 * server that omits the rest still to work).
 */
export function callRoute<C extends AnyRouteContract, T = RouteResponse<C>>(
  client: ApiClient,
  route: C,
  call: RouteCall<C>,
  options: { schema?: z.ZodType<T> } = {}
): Promise<ApiResponse<T>> {
  const schema =
    options.schema ??
    (route.response === null
      ? undefined
      : (responseSchemaOf(route, ...([call.contracts] as ContractsArg<C>)) as z.ZodType<T>))
  return client.request(route.method, routePath(route, call), {
    schema,
    query: call.query as Record<string, QueryValue> | undefined,
    body: call.body,
  })
}

/** An NDJSON route's lines, as they arrive and unparsed (`ApiClient.getLines`): the caller parses. */
export function routeLines<C extends AnyRouteContract>(
  client: ApiClient,
  route: C,
  call: RouteCall<C>
): AsyncIterable<string> {
  if (route.answer !== 'ndjson') throw new Error(`${route.id} does not answer NDJSON`)
  return client.getLines(routePath(route, call), {
    query: call.query as Record<string, QueryValue> | undefined,
  })
}
