/**
 * Signing in to a native app from the browser (`/native/confirm`): what the server says the app, the
 * account and the organisation are, then `approve`, whose POST names the two the person was shown
 * and answers where the browser goes. `changeAccount` signs this browser out and comes back to the
 * same request.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  confirmNativeSignInRoute,
  nativeSignInDetailsRoute,
  nativeSignInRoute,
} from '@rocketflare/kit-contracts/routes/auth'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ApiError } from '../api/api-client'
import { queryKeys } from '../api/query-keys'
import { callRoute, routeUrl } from '../api/route-call'
import { hardNavigate } from '../navigation/navigation'
import { useAuth } from './useAuth'

export interface NativeSignInRequest {
  redirectUri: string
  challenge: string
  state: string
}

export function useNativeSignIn(request: NativeSignInRequest) {
  const { logout } = useAuth()
  const { redirectUri, challenge, state } = request
  const details = useQuery({
    queryKey: queryKeys.auth.nativeRequest(redirectUri),
    queryFn: () => callRoute(nativeSignInDetailsRoute, { query: { redirect_uri: redirectUri } }),
    // Always who is signed in now: another tab may have changed it since.
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const confirm = useMutation({
    mutationFn: ({ userId, tenantId }: { userId: string; tenantId: string }) =>
      callRoute(
        confirmNativeSignInRoute,
        { body: { redirectUri, challenge, state, userId, tenantId } },
        { showErrorToast: false }
      ),
    onSuccess: ({ redirectTo }) => hardNavigate(redirectTo),
    onError: error => {
      if (codeOf(error) === ERROR_CODES.sessionChanged) void details.refetch()
    },
  })
  const shown = details.data
  const query = { redirect_uri: redirectUri, challenge, state }

  return {
    /** Null until the server has answered, and when it refused (`refusal`). */
    details: shown ?? null,
    /** The code of the refusal, `'unknown'` for a failure without one, or null. */
    refusal: details.error ? (codeOf(details.error) ?? 'unknown') : null,
    confirmError: confirm.error ? (codeOf(confirm.error) ?? 'unknown') : null,
    phase: confirm.isSuccess ? 'sent' : confirm.isPending ? 'working' : 'idle',
    approve: () => {
      if (shown) confirm.mutate({ userId: shown.user.id, tenantId: shown.tenant.id })
    },
    retry: () => void details.refetch(),
    changeAccount: () => logout(routeUrl(nativeSignInRoute, { query })),
  } as const
}

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : undefined)
