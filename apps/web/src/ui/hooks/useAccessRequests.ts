/** The requester's side of gated sign-up: `POST /api/access-requests` from /pending. */
import type { CreateAccessRequest } from '@rocketflare/shared/access-requests'
import { createAccessRequestRoute } from '@rocketflare/shared/routes/access'
import { useMutation } from '@tanstack/react-query'
import { useAuth } from '@/ui/hooks/useAuth'
import { callRoute } from '@/ui/lib/route-call'

export function useCreateAccessRequest() {
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: (body: CreateAccessRequest) => callRoute(createAccessRequestRoute, { body }),
    onSuccess: () => refresh(),
  })
}
