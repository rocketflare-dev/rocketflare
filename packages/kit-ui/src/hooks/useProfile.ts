/**
 * The signed-in person: `GET/PATCH /api/me`, per-tenant preferences, linked sign-in
 * providers, and the avatar upload (the `avatars` target of `/api/uploads`). Profile edits also
 * refresh the session (name/avatar live there too).
 *
 * Each request is its route's contract (`@rocketflare/kit-contracts/routes/me`, `routes/auth` for
 * the linked providers).
 */

import {
  AVATAR_MIME_TYPES,
  isAvatarMimeType,
  MAX_UPLOAD_BYTES,
  uploadResponseSchema,
} from '@rocketflare/kit-contracts/files'
import { userSchema } from '@rocketflare/kit-contracts/identity/auth'
import type {
  UpdateProfileRequest,
  UpdateTenantUserSettingsRequest,
} from '@rocketflare/kit-contracts/identity/user-settings'
import {
  listLinkedProvidersRoute,
  unlinkProviderRoute,
} from '@rocketflare/kit-contracts/routes/auth'
import {
  getMeRoute,
  getPreferencesRoute,
  updateMeRoute,
  updatePreferencesRoute,
} from '@rocketflare/kit-contracts/routes/me'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/api-client'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { useAuth } from './useAuth'

export function meQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.me.profile,
    queryFn: () => callRoute(getMeRoute, {}, { schema: userSchema }),
  })
}

export function useMe() {
  return useQuery(meQueryOptions())
}

export function useUpdateProfile() {
  const queryClient = useQueryClient()
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: (body: UpdateProfileRequest) => callRoute(updateMeRoute, { body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.me.all })
      await refresh()
    },
  })
}

// ---- Avatar upload ------------------------------------------------------------------

export const AVATAR_ACCEPT = AVATAR_MIME_TYPES.join(',')

/** Client-side check mirroring the server's 415/413 — returns a message, or null when acceptable. */
export function validateAvatarFile(file: File): string | null {
  if (!isAvatarMimeType(file.type)) return 'Choose a PNG, JPEG, GIF or WebP image'
  if (file.size === 0) return 'That file is empty'
  if (file.size > MAX_UPLOAD_BYTES) {
    return `Images must be ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB or smaller`
  }
  return null
}

/** The `avatars` upload target; the server sets `users.avatarUrl`, so refresh both caches. */
export function useUploadAvatar() {
  const queryClient = useQueryClient()
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: (file: File) =>
      api.upload('avatars', file, {
        schema: uploadResponseSchema,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.me.all })
      await queryClient.invalidateQueries({ queryKey: queryKeys.auth.all })
      await refresh()
    },
  })
}

export function preferencesQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.me.preferences,
    queryFn: () => callRoute(getPreferencesRoute, {}),
  })
}

export function useUpdatePreferences() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateTenantUserSettingsRequest) =>
      callRoute(updatePreferencesRoute, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.me.preferences }),
  })
}

// ---- Linked providers -----------------------------------------------------------------------

export function linkedProvidersQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.auth.providers,
    queryFn: () => callRoute(listLinkedProvidersRoute, {}),
  })
}

export function useLinkedProviders() {
  return useQuery(linkedProvidersQueryOptions())
}

export function useUnlinkProvider() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (provider: string): Promise<unknown> =>
      callRoute(unlinkProviderRoute, { params: { provider } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.auth.providers }),
  })
}

/** End every session of the signed-in person. On success the page has left; a failure changes nothing. */
export function useSignOutEverywhere() {
  const { logoutEverywhere } = useAuth()
  return useMutation({ mutationFn: logoutEverywhere })
}
