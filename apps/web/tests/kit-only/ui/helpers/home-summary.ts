/**
 * Home's shared fixtures: one populated `GET /api/home/summary`, its document and team, and a
 * section rendered with that summary already cached. `home.test.tsx` and each feature's Home test
 * (`home-chat.test.tsx`, `home-documents.test.tsx`) build on them.
 */
import type { ActivityEvent } from '@rocketflare/kit-contracts/activity'
import type {
  HomeDocument,
  HomeSummary,
  HomeTeam as HomeTeamPart,
} from '@rocketflare/kit-contracts/home'
import type { ReactElement } from 'react'
import { kitUi } from '@/ui/kit'
import {
  IDS,
  makeSession,
  makeTenant,
  renderWithProviders,
  stubFetch,
} from '../../../ui/helpers/renderWithProviders'

// The kit's query families as the app's UI assembly merges them: the app's view of the keys.
const { queryKeys } = kitUi

export const DOC_ID = '33333333-3333-4333-8333-333333333333'
export const at = '2025-06-01T10:00:00.000Z'
export const days = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    date: `2025-05-${String(i + 10).padStart(2, '0')}`,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    active: 0,
  }))

export const DOC: HomeDocument = {
  id: DOC_ID,
  title: 'Fire safety audit',
  status: 'indexed',
  error: null,
  chunkCount: 12,
  factCount: null,
  createdAt: new Date(at),
}

export const TEAM: HomeTeamPart = {
  members: [
    { userId: IDS.user, name: 'Olivia Bennett', avatarUrl: null, role: 'owner' },
    { userId: IDS.otherUser, name: 'Marcus Adeyemi', avatarUrl: null, role: 'admin' },
  ],
  total: 2,
  roles: { owner: 1, admin: 1, member: 0 },
  support: 0,
  invitations: {
    total: 1,
    recent: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        email: 'bob@example.test',
        createdAt: new Date(at),
      },
    ],
  },
}

export const INVITED: ActivityEvent = {
  id: '55555555-5555-4555-8555-555555555555',
  tenantId: IDS.tenant,
  userId: IDS.user,
  type: 'member.invited',
  subjectType: 'Invitation',
  subjectId: null,
  metadata: { email: 'bob@example.test', role: 'member' },
  createdAt: new Date(at),
  actor: { name: 'Olivia Bennett', email: 'owner@example.test' },
}

export function summary(overrides: Partial<HomeSummary> = {}): HomeSummary {
  return {
    chat: { ready: true },
    agents: { days: days(14), recent: [], previous: { runs: 0, succeeded: 0 }, byAgent: [] },
    knowledge: { recent: [DOC], total: 1, pending: 0 },
    integrations: null,
    team: TEAM,
    spend: null,
    activity: [INVITED],
    ...overrides,
  }
}

export const member = () => makeSession({ tenant: makeTenant({ role: 'member' }) })

/** Render one section with the summary already cached (no fetch needed for the summary). */
export function renderSection(ui: ReactElement, data: HomeSummary, session = makeSession()) {
  stubFetch({ 'GET /api/home/summary': data })
  const result = renderWithProviders(ui, { session })
  result.queryClient.setQueryData(queryKeys.home.summary, data)
  return result
}
