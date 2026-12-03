/**
 * Request pins for the knowledge area's UI callers (`/api/knowledge`): every hook in
 * `useKnowledge.ts`. Each case pins the request (method, path and query, body, headers) and what an
 * action does with a 409 (the item moved: no toast, the family refetched) and any other failure (a
 * toast).
 */

import {
  isStaleItem,
  useDocumentFacts,
  useEntityCard,
  useKeepEntitySeparate,
  useKnowledgeEntities,
  useMentionedFacts,
  useMergeEntity,
  useMyReviewCount,
  usePromoteCandidates,
  usePromoteEntity,
  useReviewFact,
  useReviewItems,
} from '@rocketflare/kit-ui/hooks/useKnowledge'
import { describe, expect } from 'vitest'
import { envelope, type PinCase, pinRequests } from './helpers/route-pins'

const ID = 'ent/1 ?'
const ID_ENC = encodeURIComponent(ID)

type Mutation = { mutate: (v: unknown) => void; error: unknown }
const mutate =
  (vars?: unknown) =>
  (m: unknown): void =>
    (m as Mutation).mutate(vars)

const NO_TOAST_ON_409 = (_m: unknown, { toasts }: { toasts: string[] }) => {
  expect(isStaleItem((_m as Mutation).error)).toBe(true)
  expect(toasts).toEqual([])
}

describe('knowledge: what each hook requests', () => {
  pinRequests([
    {
      name: 'useReviewItems: filters, empty ones left out',
      hook: () =>
        useReviewItems({ page: 1, pageSize: 25, kind: '', entityType: 'company', mine: true }),
      sends: {
        method: 'GET',
        url: '/api/knowledge/review?page=1&pageSize=25&entityType=company&mine=true',
      },
    },
    {
      name: 'useMyReviewCount',
      hook: () => useMyReviewCount(),
      sends: { method: 'GET', url: '/api/knowledge/review?mine=true&pageSize=1' },
    },
    {
      name: 'useEntityCard',
      hook: () => useEntityCard('company/x', ID),
      sends: {
        method: 'GET',
        url: `/api/knowledge/entities/${encodeURIComponent('company/x')}/${ID_ENC}`,
      },
    },
    {
      name: 'usePromoteCandidates: the query trimmed',
      hook: () => usePromoteCandidates(ID, '  acme '),
      sends: { method: 'GET', url: `/api/knowledge/entities/${ID_ENC}/promote-candidates?q=acme` },
    },
    {
      name: 'usePromoteCandidates: an empty query sends none',
      hook: () => usePromoteCandidates(ID, ' '),
      sends: { method: 'GET', url: `/api/knowledge/entities/${ID_ENC}/promote-candidates` },
    },
    {
      name: 'useMentionedFacts',
      hook: () => useMentionedFacts('acme & co'),
      sends: { method: 'GET', url: '/api/knowledge/mentioned?q=acme+%26+co' },
    },
    {
      name: 'useDocumentFacts',
      hook: () => useDocumentFacts(ID),
      sends: { method: 'GET', url: `/api/knowledge/documents/${ID_ENC}/facts` },
    },
    {
      name: 'useKnowledgeEntities: no filters',
      hook: () => useKnowledgeEntities({}),
      sends: { method: 'GET', url: '/api/knowledge/entities' },
    },
    {
      name: 'useKnowledgeEntities: lists comma-joined',
      hook: () =>
        useKnowledgeEntities({
          page: 2,
          pageSize: 10,
          types: ['company', 'person'],
          sourceKinds: ['document'],
          needsLook: true,
          q: ' acme ',
        }),
      sends: {
        method: 'GET',
        url: '/api/knowledge/entities?page=2&pageSize=10&type=company%2Cperson&sourceKind=document&needsLook=true&q=acme',
      },
    },
    {
      name: 'useReviewFact',
      hook: () => useReviewFact(),
      run: mutate({ factId: ID, action: 'confirm' }),
      sends: {
        method: 'POST',
        url: `/api/knowledge/facts/${ID_ENC}/review`,
        body: { action: 'confirm' },
      },
    },
    {
      name: 'useReviewFact: 409, the item moved, no toast',
      hook: () => useReviewFact(),
      run: mutate({ factId: ID, action: 'reject' }),
      sends: {
        method: 'POST',
        url: `/api/knowledge/facts/${ID_ENC}/review`,
        body: { action: 'reject' },
      },
      answer: () => envelope(409, 'fact_not_pending'),
      after: NO_TOAST_ON_409,
    },
    {
      name: 'useReviewFact: any other failure toasts',
      hook: () => useReviewFact(),
      run: mutate({ factId: ID, action: 'reject' }),
      sends: {
        method: 'POST',
        url: `/api/knowledge/facts/${ID_ENC}/review`,
        body: { action: 'reject' },
      },
      answer: () => envelope(404, 'feature_disabled', 'Off'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Off']),
    },
    {
      name: 'useMergeEntity',
      hook: () => useMergeEntity(),
      run: mutate({ entityId: ID, into: { kind: 'entity', id: 'e2' } }),
      sends: {
        method: 'POST',
        url: `/api/knowledge/entities/${ID_ENC}/merge`,
        body: { into: { kind: 'entity', id: 'e2' } },
      },
    },
    {
      name: 'usePromoteEntity',
      hook: () => usePromoteEntity(),
      run: mutate({ entityId: ID, id: 'row-9' }),
      sends: {
        method: 'POST',
        url: `/api/knowledge/entities/${ID_ENC}/promote`,
        body: { id: 'row-9' },
      },
    },
    {
      name: 'usePromoteEntity: 409, no toast',
      hook: () => usePromoteEntity(),
      run: mutate({ entityId: ID, id: 'row-9' }),
      sends: {
        method: 'POST',
        url: `/api/knowledge/entities/${ID_ENC}/promote`,
        body: { id: 'row-9' },
      },
      answer: () => envelope(409, 'conflict'),
      after: NO_TOAST_ON_409,
    },
    {
      name: 'useKeepEntitySeparate',
      hook: () => useKeepEntitySeparate(),
      run: mutate({ entityId: ID }),
      sends: { method: 'POST', url: `/api/knowledge/entities/${ID_ENC}/keep-separate` },
    },
  ] as PinCase<unknown>[])
})
