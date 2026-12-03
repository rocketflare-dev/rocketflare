/**
 * Calling a route through its contract (`@rocketflare/shared/routes/<area>`): the method and the
 * path come from the contract, the holes are filled and encoded by `pathOf`, the query is written
 * the way every kit hook writes one (`toSearchParams`: empty values left out, the caller's key
 * order), and a JSON answer is parsed with the contract's response schema, resolved against the
 * app's contracts (`useContracts()`) when it embeds a closed set. A hook never writes a path: the
 * contract is the one place it exists, and the conformance suite holds the app's route to it.
 *
 * The request goes through the one client (`api-client.ts`), so the cookie, the CSRF marker, the
 * error envelope, the 401 handler and the toast defaults (none for a GET, an error toast for a
 * write) are the client's, unchanged. The body and query are not validated here: the route
 * validates them, and its 400 is the one refusal a caller sees.
 */
import {
  type AnyRouteContract,
  type PathArgs,
  type PathParamNames,
  type PathParams,
  pathOf,
  type RouteBody,
  type RouteQuery,
  type RouteResponse,
  type RouteSlice,
  resolveSchema,
} from '@rocketflare/kit-contracts/routes/contract'
import type { z } from 'zod'
import { type ApiRequestOptions, api } from './api-client'
import { toSearchParams } from './query-keys'

/** What a call of `C` takes: the path's holes, its query, its body and the contracts it needs. */
export type RouteCall<C extends AnyRouteContract> = ([PathParamNames<C['path']>] extends [never]
  ? { params?: undefined }
  : { params: PathParams<C['path']> }) &
  (RouteQuery<C> extends undefined ? { query?: undefined } : { query?: RouteQuery<C> }) &
  (RouteBody<C> extends undefined ? { body?: undefined } : { body?: RouteBody<C> }) &
  (RouteSlice<C> extends undefined ? { contracts?: undefined } : { contracts: RouteSlice<C> })

/** The URL a call of `route` requests: the filled path, then its query (`?a=1`, or nothing). */
export function routeUrl<C extends AnyRouteContract>(
  route: C,
  call: Pick<RouteCall<C>, 'params' | 'query'>
): string {
  const args = (call.params === undefined ? [] : [call.params]) as PathArgs<C['path']>
  return `${pathOf(route, ...args)}${call.query ? toSearchParams(call.query) : ''}`
}

/**
 * Send `route` and parse its JSON answer with the contract's response schema (none for a contract
 * answering no body). `options` are the client's own (`showErrorToast`…); `schema` replaces the
 * contract's only with a view DERIVED from it (`.partial()`, `.optional()`).
 */
export function callRoute<C extends AnyRouteContract, T = RouteResponse<C>>(
  route: C,
  call: RouteCall<C>,
  options: ApiRequestOptions<T> = {}
): Promise<T> {
  if (route.answer !== 'json') throw new Error(`${route.id} does not answer JSON`)
  const url = routeUrl(route, call as Pick<RouteCall<C>, 'params' | 'query'>)
  const schema =
    options.schema ??
    (route.response === null
      ? undefined
      : (resolveSchema(route.response, call.contracts) as z.ZodType<T, unknown>))
  const opts: ApiRequestOptions<T> = { ...options, schema }
  switch (route.method) {
    case 'GET':
      return api.get<T>(url, opts)
    case 'POST':
      return api.post<T>(url, call.body, opts)
    case 'PUT':
      return api.put<T>(url, call.body, opts)
    case 'PATCH':
      return api.patch<T>(url, call.body, opts)
    case 'DELETE':
      return api.delete<T>(url, call.body, opts)
  }
}
