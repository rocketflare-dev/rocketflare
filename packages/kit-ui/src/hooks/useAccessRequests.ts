/** The requester's side of gated sign-up: `POST /api/access-requests` from /pending. */
import type { CreateAccessRequest } from '@rocketflare/kit-contracts/identity/access-requests'
import { createAccessRequestRoute } from '@rocketflare/kit-contracts/routes/access'
import { useMutation } from '@tanstack/react-query'
import { callRoute } from '../api/route-call'
import { useAuth } from './useAuth'

export function useCreateAccessRequest() {
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: (body: CreateAccessRequest) => callRoute(createAccessRequestRoute, { body }),
    onSuccess: () => refresh(),
  })
}
