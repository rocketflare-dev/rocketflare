/**
 * Groups and resource visibility. Administering groups is admin+ (`manage Group`); the
 * only read a plain member makes here is `useMyGroups` (`GET /api/groups/mine`), which is what the
 * profile shows and what the visibility picker offers them.
 *
 * The family root is `['groups']` on purpose: the server nudges `entity.changed { entity:
 * 'groups' }` from every group mutation and `access.changed` names the same root, so
 * `WebSocketProvider` refreshes this whole area with no socket code in these hooks.
 */

import type {
  AddGroupMembersRequest,
  CreateGroupRequest,
  CreateGroupTypeRequest,
  SetVisibilityRequest,
  UpdateGroupRequest,
  UpdateGroupTypeRequest,
} from '@rocketflare/kit-contracts/org/groups'
import { setDocumentVisibilityRoute } from '@rocketflare/kit-contracts/routes/documents'
import {
  addGroupMembersRoute,
  createGroupRoute,
  createGroupTypeRoute,
  deleteGroupRoute,
  deleteGroupTypeRoute,
  getGroupRoute,
  listGroupsRoute,
  listGroupTypesRoute,
  listMyGroupsRoute,
  removeGroupMemberRoute,
  updateGroupRoute,
  updateGroupTypeRoute,
} from '@rocketflare/kit-contracts/routes/groups'
import { setMemberGroupsRoute } from '@rocketflare/kit-contracts/routes/members'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { usePermissions } from './usePermissions'

/** `?force=1` when the caller has answered the 409; nothing otherwise. */
const forceQuery = (force?: boolean) => ({ force: force ? '1' : undefined })

// ---- Reads ------------------------------------------------------------------------------------

export function useGroupTypes(enabled = true) {
  return useQuery({
    queryKey: queryKeys.groups.types,
    queryFn: () => callRoute(listGroupTypesRoute, {}),
    enabled,
  })
}

export function useGroups(typeId?: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.groups.list(typeId ? { typeId } : {}),
    queryFn: () => callRoute(listGroupsRoute, { query: { typeId } }),
    enabled,
  })
}

export function useGroup(id: string | null) {
  return useQuery({
    queryKey: queryKeys.groups.detail(id ?? ''),
    queryFn: () => callRoute(getGroupRoute, { params: { id: id ?? '' } }),
    enabled: Boolean(id),
  })
}

/**
 * A person's OWN groups — the profile list, and what the picker offers them. Not asked for without
 * `read Group`, which every built-in role holds and an app's own may not: the server refuses it.
 */
export function useMyGroups() {
  const { can } = usePermissions()
  return useQuery({
    queryKey: queryKeys.groups.mine,
    queryFn: () => callRoute(listMyGroupsRoute, {}),
    enabled: can('read', 'Group'),
  })
}

// ---- Writes -----------------------------------------------------------------------------------

/** One invalidation covers types, groups and any open detail — they share the `['groups']` root. */
function useGroupsInvalidation() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.groups.all })
}

export function useCreateGroupType() {
  const invalidate = useGroupsInvalidation()
  return useMutation({
    mutationFn: (body: CreateGroupTypeRequest) => callRoute(createGroupTypeRoute, { body }),
    onSuccess: invalidate,
  })
}

export function useUpdateGroupType() {
  const invalidate = useGroupsInvalidation()
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateGroupTypeRequest & { id: string }) =>
      callRoute(updateGroupTypeRoute, { params: { id }, body }),
    onSuccess: invalidate,
  })
}

/**
 * `force` is how the caller answers the 409 the API raises while the type or group still controls
 * access to something — never a default, because the answer narrows what people can see.
 */
export function useDeleteGroupType() {
  const invalidate = useGroupsInvalidation()
  return useMutation({
    mutationFn: ({ id, force }: { id: string; force?: boolean }): Promise<unknown> =>
      callRoute(deleteGroupTypeRoute, { params: { id }, query: forceQuery(force) }),
    onSuccess: invalidate,
  })
}

export function useCreateGroup() {
  const invalidate = useGroupsInvalidation()
  return useMutation({
    mutationFn: (body: CreateGroupRequest) => callRoute(createGroupRoute, { body }),
    onSuccess: invalidate,
  })
}

export function useUpdateGroup() {
  const invalidate = useGroupsInvalidation()
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateGroupRequest & { id: string }) =>
      callRoute(updateGroupRoute, { params: { id }, body }),
    onSuccess: invalidate,
  })
}

export function useDeleteGroup() {
  const invalidate = useGroupsInvalidation()
  return useMutation({
    mutationFn: ({ id, force }: { id: string; force?: boolean }): Promise<unknown> =>
      callRoute(deleteGroupRoute, { params: { id }, query: forceQuery(force) }),
    onSuccess: invalidate,
  })
}

export function useAddGroupMembers() {
  const invalidate = useGroupsInvalidation()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: AddGroupMembersRequest & { id: string }) =>
      callRoute(addGroupMembersRoute, { params: { id }, body }),
    onSuccess: () => {
      invalidate()
      queryClient.invalidateQueries({ queryKey: queryKeys.members.all })
    },
  })
}

export function useRemoveGroupMember() {
  const invalidate = useGroupsInvalidation()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string }): Promise<unknown> =>
      callRoute(removeGroupMemberRoute, { params: { id, userId } }),
    onSuccess: () => {
      invalidate()
      queryClient.invalidateQueries({ queryKey: queryKeys.members.all })
    },
  })
}

/** The People page's "Edit groups": one member's groups, replaced wholesale. */
export function useSetMemberGroups() {
  const invalidate = useGroupsInvalidation()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, groupIds }: { userId: string; groupIds: string[] }) =>
      callRoute(setMemberGroupsRoute, { params: { userId }, body: { groupIds } }),
    onSuccess: () => {
      invalidate()
      queryClient.invalidateQueries({ queryKey: queryKeys.members.all })
    },
  })
}

// ---- Visibility ---------------------------------------------------------------------------------

export interface SetVisibilityInput extends SetVisibilityRequest {
  id: string
}

export function useSetDocumentVisibility() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: SetVisibilityInput) =>
      callRoute(setDocumentVisibilityRoute, { params: { id }, body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
  })
}
