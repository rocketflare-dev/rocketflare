/**
 * Route pins for the kit hooks outside `/auth` and the AI areas: the request each query factory,
 * query hook and mutation sends, byte for byte (`helpers/hook-pins.tsx`). A request the page's own
 * test holds is not repeated here. What a hook does with an answer it branches on is pinned in its own test below
 * the tables, or in the page test that already covers it.
 */

import {
  UPLOAD_ID,
  UPLOAD_PUT_URL,
  uploadRoutes,
} from '@rocketflare/kit-testkit/fixtures/upload-routes'
import { IDS, jsonResponse, makeSession } from '@rocketflare/kit-testkit/integration'
import { act, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useCreateAccessRequest } from '../../src/hooks/useAccessRequests'
import { activityQueryOptions } from '../../src/hooks/useActivity'
import {
  adminTenantQueryOptions,
  useAdminDeleteTenant,
  useEnterSupport,
  useLeaveSupport,
  useSetTenantExternalOrg,
  useSuspendTenant,
} from '../../src/hooks/useAdminTenants'
import {
  adminUserQueryOptions,
  adminUsersQueryOptions,
  useBlockUser,
  useSetGlobalAdmin,
} from '../../src/hooks/useAdminUsers'
import { useRevokeApiKey } from '../../src/hooks/useApiKeys'
import { appInfoQueryOptions } from '../../src/hooks/useAppInfo'
import {
  featureFlagsQueryOptions,
  useClearTenantOverride,
  useFlagOverrides,
  useSetTenantOverride,
  useUpdateFeatureFlag,
} from '../../src/hooks/useFeatureFlags'
import {
  useAddGroupMembers,
  useDeleteGroup,
  useDeleteGroupType,
  useGroups,
  useMyGroups,
  useRemoveGroupMember,
  useSetDocumentVisibility,
  useSetMemberGroups,
  useUpdateGroup,
  useUpdateGroupType,
} from '../../src/hooks/useGroups'
import { homeSummaryQueryOptions } from '../../src/hooks/useHome'
import {
  invitationsQueryOptions,
  useResendInvitation,
  useRevokeInvitation,
} from '../../src/hooks/useInvitations'
import { useRevokeMcpConnection } from '../../src/hooks/useMcp'
import { useRemoveMember } from '../../src/hooks/useMembers'
import { unreadCountQueryOptions, useMarkNotificationsRead } from '../../src/hooks/useNotifications'
import { pendingInvitationsQueryOptions } from '../../src/hooks/usePendingInvitations'
import {
  meQueryOptions,
  preferencesQueryOptions,
  useUpdatePreferences,
  useUpdateProfile,
  useUploadAvatar,
} from '../../src/hooks/useProfile'
import {
  tenantQueryOptions,
  tenantSettingsQueryOptions,
  useCreateTenant,
  useDeleteTenant,
  useUpdateTenant,
  useUpdateTenantSettings,
} from '../../src/hooks/useTenant'
import { useContracts } from '../../src/kit-ui'
import { itPins, mutate, pinHook, recordRequests, runQueryFn, sentPins } from './helpers/hook-pins'

const NOW = '2026-01-01T00:00:00.000Z'
const ID = '33333333-3333-4333-8333-333333333333'
const GROUP = '44444444-4444-4444-8444-444444444444'
const { user: USER, tenant: TENANT } = IDS

describe('route pins: members', () => {
  itPins([
    {
      name: 'remove',
      mutation: () => useRemoveMember(),
      variables: USER,
      pins: [`DELETE /api/members/${USER}`],
    },
    {
      name: 'set a member’s groups',
      mutation: () => useSetMemberGroups(),
      variables: { userId: USER, groupIds: [GROUP] },
      pins: [`PUT /api/members/${USER}/groups {"groupIds":["${GROUP}"]}`],
    },
  ])
})

describe('route pins: invitations', () => {
  itPins([
    {
      name: 'list',
      query: () => invitationsQueryOptions({ page: 1, pageSize: 25 }),
      pins: ['GET /api/invitations?page=1&pageSize=25'],
    },
    {
      name: 'resend',
      mutation: () => useResendInvitation(),
      variables: ID,
      pins: [`POST /api/invitations/${ID}/resend`],
    },
    {
      name: 'revoke',
      mutation: () => useRevokeInvitation(),
      variables: ID,
      pins: [`DELETE /api/invitations/${ID}`],
    },
    {
      name: 'mine, pending',
      query: () => pendingInvitationsQueryOptions(),
      pins: ['GET /api/invitations/pending'],
    },
  ])
})

describe('route pins: tenant', () => {
  itPins([
    { name: 'read', query: () => tenantQueryOptions(), pins: ['GET /api/tenant'] },
    {
      name: 'settings',
      query: () => tenantSettingsQueryOptions(),
      pins: ['GET /api/tenant/settings'],
    },
    {
      name: 'update',
      mutation: () => useUpdateTenant(),
      variables: { name: 'Acme Ltd' },
      pins: ['PATCH /api/tenant {"name":"Acme Ltd"}'],
    },
    {
      name: 'update settings',
      mutation: () => useUpdateTenantSettings(),
      variables: { defaultLocale: 'en-GB' },
      pins: ['PATCH /api/tenant/settings {"defaultLocale":"en-GB"}'],
    },
    {
      name: 'create',
      mutation: () => useCreateTenant(),
      variables: { name: 'Beta', slug: 'beta' },
      pins: ['POST /api/tenants {"name":"Beta","slug":"beta"}'],
    },
    {
      name: 'delete',
      mutation: () => useDeleteTenant(),
      variables: 'acme',
      pins: ['DELETE /api/tenant {"confirm":"acme"}'],
    },
  ])

  it('create: a session answer is applied as is; a tenant answer is selected', async () => {
    const created = { id: IDS.otherTenant, name: 'Beta', slug: 'beta' }
    const sent = recordRequests(url =>
      url === '/api/tenants'
        ? jsonResponse({ ...created, status: 'active', createdAt: NOW, updatedAt: NOW }, 201)
        : jsonResponse(makeSession())
    )
    const { result } = pinHook(() => useCreateTenant())
    await mutate(result.current, { name: 'Beta', slug: 'beta' })
    expect(await sentPins(sent, 2)).toEqual([
      'POST /api/tenants {"name":"Beta","slug":"beta"}',
      `POST /auth/select-tenant {"tenantId":"${IDS.otherTenant}"}`,
    ])
  })
})

describe('route pins: me', () => {
  itPins([
    { name: 'read', query: () => meQueryOptions(), pins: ['GET /api/me'] },
    {
      name: 'update',
      mutation: () => useUpdateProfile(),
      variables: { name: 'Olive' },
      pins: ['PATCH /api/me {"name":"Olive"}'],
    },
    {
      name: 'preferences',
      query: () => preferencesQueryOptions(),
      pins: ['GET /api/me/preferences'],
    },
    {
      name: 'update preferences',
      mutation: () => useUpdatePreferences(),
      variables: { notifyByEmail: false },
      pins: ['PATCH /api/me/preferences {"notifyByEmail":false}'],
    },
  ])
})

describe('route pins: uploads', () => {
  it('avatar: presign, PUT the file to the answered URL, confirm', async () => {
    const routes = uploadRoutes(jsonResponse({ id: ID }, 201))
    const sent = recordRequests((url, init) => {
      const path = url.startsWith('http') ? new URL(url).pathname : url
      const entry = routes[`${init.method} ${path}`]
      return typeof entry === 'function'
        ? (entry(init, new URL(url, 'http://x')) as Response)
        : (entry as Response)
    })
    const { result } = pinHook(() => useUploadAvatar())
    const file = new File(['png'], 'me.png', { type: 'image/png' })
    await mutate(result.current, file)
    await act(async () => undefined)
    expect(sent.map(r => `${r.method} ${r.url}${r.body ? ` ${r.body}` : ''}`)).toEqual([
      'POST /api/uploads {"target":"avatars","name":"me.png","contentType":"image/png","size":3}',
      `PUT ${UPLOAD_PUT_URL}`,
      `POST /api/uploads/${UPLOAD_ID}/confirm`,
    ])
    expect(sent[1]?.init.credentials).toBe('omit')
    expect(sent[1]?.init.headers).toEqual({ 'Content-Type': 'image/png', 'If-None-Match': '*' })
  })
})

describe('route pins: access requests, activity, keys, notifications, home, health', () => {
  itPins([
    {
      name: 'access request',
      mutation: () => useCreateAccessRequest(),
      variables: { email: 'a@b.test', message: 'hi' },
      pins: ['POST /api/access-requests {"email":"a@b.test","message":"hi"}'],
    },
    {
      name: 'activity',
      query: () => activityQueryOptions({ page: 1, pageSize: 50, type: 'member.joined' }),
      pins: ['GET /api/activity?page=1&pageSize=50&type=member.joined'],
    },
    {
      name: 'key revoke',
      mutation: () => useRevokeApiKey(),
      variables: ID,
      pins: [`DELETE /api/keys/${ID}`],
    },
    {
      name: 'unread count',
      query: () => unreadCountQueryOptions(),
      pins: ['GET /api/notifications/unread-count'],
    },
    {
      name: 'mark read',
      mutation: () => useMarkNotificationsRead(),
      variables: { ids: [ID] },
      pins: [`POST /api/notifications/read {"ids":["${ID}"]}`],
    },
    {
      name: 'mark all read',
      mutation: () => useMarkNotificationsRead(),
      variables: { all: true },
      pins: ['POST /api/notifications/read {"all":true}'],
    },
    { name: 'home', query: () => homeSummaryQueryOptions(), pins: ['GET /api/home/summary'] },
    { name: 'health', query: () => appInfoQueryOptions(), pins: ['GET /api/health'] },
  ])
})

describe('route pins: groups', () => {
  itPins([
    {
      name: 'list of a type',
      hook: () => useGroups(GROUP),
      pins: [`GET /api/groups?typeId=${GROUP}`],
    },
    { name: 'mine', hook: () => useMyGroups(), pins: ['GET /api/groups/mine'] },
    {
      name: 'update type',
      mutation: () => useUpdateGroupType(),
      variables: { id: GROUP, name: 'Teams' },
      pins: [`PATCH /api/groups/types/${GROUP} {"name":"Teams"}`],
    },
    {
      name: 'delete type',
      mutation: () => useDeleteGroupType(),
      variables: { id: GROUP },
      pins: [`DELETE /api/groups/types/${GROUP}`],
    },
    {
      name: 'delete type, forced',
      mutation: () => useDeleteGroupType(),
      variables: { id: GROUP, force: true },
      pins: [`DELETE /api/groups/types/${GROUP}?force=1`],
    },
    {
      name: 'update',
      mutation: () => useUpdateGroup(),
      variables: { id: GROUP, name: 'Money' },
      pins: [`PATCH /api/groups/${GROUP} {"name":"Money"}`],
    },
    {
      name: 'delete, forced',
      mutation: () => useDeleteGroup(),
      variables: { id: GROUP, force: true },
      pins: [`DELETE /api/groups/${GROUP}?force=1`],
    },
    {
      name: 'add members',
      mutation: () => useAddGroupMembers(),
      variables: { id: GROUP, userIds: [USER] },
      pins: [`POST /api/groups/${GROUP}/members {"userIds":["${USER}"]}`],
    },
    {
      name: 'remove a member',
      mutation: () => useRemoveGroupMember(),
      variables: { id: GROUP, userId: USER },
      pins: [`DELETE /api/groups/${GROUP}/members/${USER}`],
    },
    {
      name: 'document visibility',
      mutation: () => useSetDocumentVisibility(),
      variables: { id: ID, visibility: 'groups', groupIds: [GROUP] },
      pins: [
        `PUT /api/ai/documents/${ID}/visibility {"visibility":"groups","groupIds":["${GROUP}"]}`,
      ],
    },
  ])
})

describe('route pins: mcp', () => {
  itPins([
    {
      name: 'revoke one, as the organisation',
      mutation: () => useRevokeMcpConnection('tenant'),
      variables: ID,
      pins: [`DELETE /api/mcp/connections/${ID}`],
    },
  ])
})

describe('route pins: admin', () => {
  itPins([
    {
      name: 'tenant',
      query: () => adminTenantQueryOptions(TENANT),
      pins: [`GET /api/admin/tenants/${TENANT}`],
    },
    {
      name: 'suspend',
      mutation: () => useSuspendTenant(TENANT),
      variables: true,
      pins: [`POST /api/admin/tenants/${TENANT}/suspend {"suspended":true}`],
    },
    {
      name: 'delete',
      mutation: () => useAdminDeleteTenant(TENANT),
      variables: 'acme',
      pins: [`DELETE /api/admin/tenants/${TENANT} {"confirm":"acme"}`],
    },
    {
      name: 'external org',
      mutation: () => useSetTenantExternalOrg(TENANT),
      variables: null,
      pins: [`PUT /api/admin/tenants/${TENANT}/external-org {"externalOrgId":null}`],
    },
    {
      name: 'enter as support',
      mutation: () => useEnterSupport(TENANT),
      respond: () => jsonResponse(makeSession()),
      pins: [`POST /api/admin/tenants/${TENANT}/support/enter`],
    },
    {
      name: 'leave support',
      mutation: () => useLeaveSupport(TENANT),
      pins: [`POST /api/admin/tenants/${TENANT}/support/leave`],
    },
    {
      name: 'users',
      query: () => adminUsersQueryOptions({ page: 2, q: 'olive', filter: 'blocked' }),
      pins: ['GET /api/admin/users?page=2&q=olive&filter=blocked'],
    },
    {
      name: 'user',
      query: () => adminUserQueryOptions(USER),
      pins: [`GET /api/admin/users/${USER}`],
    },
    {
      name: 'global admin',
      mutation: () => useSetGlobalAdmin(USER),
      variables: true,
      pins: [`POST /api/admin/users/${USER}/global-admin {"isGlobalAdmin":true}`],
    },
    {
      name: 'block',
      mutation: () => useBlockUser(USER),
      variables: false,
      pins: [`POST /api/admin/users/${USER}/block {"blocked":false}`],
    },
    {
      name: 'flag overrides',
      hook: () => useFlagOverrides('knowledge-facts', true),
      pins: ['GET /api/admin/feature-flags/knowledge-facts/overrides'],
    },
    {
      name: 'update a flag',
      mutation: () => useUpdateFeatureFlag('knowledge-facts'),
      variables: { state: 'on' },
      pins: ['PATCH /api/admin/feature-flags/knowledge-facts {"state":"on"}'],
    },
    {
      name: 'set an override',
      mutation: () => useSetTenantOverride('knowledge-facts'),
      variables: { tenantId: TENANT, enabled: true },
      pins: [`PUT /api/admin/feature-flags/knowledge-facts/overrides/${TENANT} {"enabled":true}`],
    },
    {
      name: 'clear an override',
      mutation: () => useClearTenantOverride('knowledge-facts'),
      variables: TENANT,
      pins: [`DELETE /api/admin/feature-flags/knowledge-facts/overrides/${TENANT}`],
    },
  ])

  it('feature flags: GET /api/admin/feature-flags', async () => {
    const sent = recordRequests(() => jsonResponse({ items: [] }))
    const { result } = pinHook(() => useContracts())
    await runQueryFn(featureFlagsQueryOptions(result.current)).catch(() => undefined)
    expect(await sentPins(sent)).toEqual(['GET /api/admin/feature-flags'])
  })
})

describe('admin delete: a failed onTenantDeleting hook', () => {
  const conflict = (code: string) =>
    jsonResponse({ error: 'stopped', statusCode: 409, code, details: { unit: 'u' } }, 409)

  it('after tenant_deletion_hook_failed, the next delete forces; reset() clears it', async () => {
    let answers = [conflict('tenant_deletion_hook_failed'), new Response(null, { status: 204 })]
    const sent = recordRequests(() => answers.shift() ?? new Response(null, { status: 204 }))
    const { result } = pinHook(() => useAdminDeleteTenant(TENANT))
    await mutate(result.current, 'acme')
    await waitFor(() =>
      expect(result.current.hookFailure?.code).toBe('tenant_deletion_hook_failed')
    )
    await mutate(result.current, 'acme')
    expect(await sentPins(sent, 2)).toEqual([
      `DELETE /api/admin/tenants/${TENANT} {"confirm":"acme"}`,
      `DELETE /api/admin/tenants/${TENANT} {"confirm":"acme","force":true}`,
    ])

    answers = [conflict('tenant_deletion_hook_failed')]
    const again = pinHook(() => useAdminDeleteTenant(TENANT))
    await mutate(again.result.current, 'acme')
    await waitFor(() => expect(again.result.current.hookFailure).not.toBeNull())
    act(() => again.result.current.reset())
    await waitFor(() => expect(again.result.current.hookFailure).toBeNull())
  })

  it('a refusal is never forced', async () => {
    const sent = recordRequests(() => conflict('tenant_deletion_refused'))
    const { result } = pinHook(() => useAdminDeleteTenant(TENANT))
    await mutate(result.current, 'acme')
    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(result.current.hookFailure).toBeNull()
    await mutate(result.current, 'acme')
    expect(await sentPins(sent, 2)).toEqual([
      `DELETE /api/admin/tenants/${TENANT} {"confirm":"acme"}`,
      `DELETE /api/admin/tenants/${TENANT} {"confirm":"acme"}`,
    ])
  })
})
