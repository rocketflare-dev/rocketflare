/** `GET /auth/methods`: which sign-in methods the server has configured — drives Login. */
import { getAuthMethodsRoute } from '@rocketflare/shared/routes/session'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export function authMethodsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.auth.methods,
    queryFn: () => callRoute(getAuthMethodsRoute, {}),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export function useAuthMethods() {
  return useQuery(authMethodsQueryOptions())
}
