/**
 * Settings → Knowledge (`/api/ai/knowledge`): whether facts are read from the organisation's
 * documents, what they are collected about and what they cost, with the organisation's own switch.
 * Not under `/api/knowledge`, which is dark while the facts are off. Admins only (`manage AiConfig`,
 * as every AI cost setting); who may decide is kit-core's (`featureStandingFor`).
 */
import type { KnowledgeSettings } from '@rocketflare/kit-contracts/ai/knowledge-settings'
import { estimateCostMicrocents } from '@rocketflare/kit-contracts/ai/pricing'
import { KNOWLEDGE_USAGE_FEATURES } from '@rocketflare/kit-contracts/ai/usage'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import {
  featureStandingFor,
  setOrganisationFeature,
  tenantFeatures,
} from '@rocketflare/kit-core/features/internal/features'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import {
  enqueueJob,
  requireJobsQueue,
  type ValidatedJobs,
} from '@rocketflare/kit-core/jobs/internal/producer'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { HostSlice } from '@rocketflare/kit-core/platform/host'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import {
  nudge,
  type Realtime,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import type { AiConfig } from '../config'
import { AiNotConfiguredError } from '../models/internal/errors'
import { knowledgeSpendToday, summarizeUsage } from '../spend/usage'
import { type EntityTypeUnit, openEntityTypes } from './facts/internal/registry'
import { currentReader } from './facts/reader'
import { claimDocuments, countFactsReading, releaseClaims } from './facts/unread'
import type { AiKnowledgeDatabase } from './internal/database'

const FACTS = 'knowledge-facts'
const SPEND_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

interface KnowledgeSettingsScope {
  db: AiKnowledgeDatabase
  cfg: AiConfig
  platform: Pick<Platform, 'ai'>
  /** The app's units and contracts (`hostOf(c)`). */
  host: HostSlice<'features'> & { units: readonly EntityTypeUnit[] }
  tenantId: string
  auth: AuthContext
}

function admit({ auth, host }: KnowledgeSettingsScope): void {
  assertCan(auth.ability, 'manage', 'AiConfig')
  if (!host.units.some(unit => unit.id === KIT_UNIT_IDS.knowledge)) throw new NotFoundError()
}

/** Off in Admin (or not in this deployment), facts have no settings: a 404, as every facts route. */
async function admitOffered(scope: KnowledgeSettingsScope): Promise<void> {
  admit(scope)
  const { db, cfg, host, tenantId, auth } = scope
  // A role ahead of the rollout (`aheadOfRollout`) has facts before its organisation does.
  if (auth.features.includes(FACTS)) return
  const { offered } = await featureStandingFor(asAppDatabase(db), cfg, host, FACTS, tenantId)
  if (!offered) throw new NotFoundError('Facts are off', ERROR_CODES.featureDisabled)
}

/** Tokens of one call beside the document's text (the prompt, the types, known entities), about. */
const CALL_OVERHEAD_TOKENS = 3500
/** Tokens a chunk adds, without its overlap with the one before. */
const CHUNK_TOKENS = 700
/** What a call answers, with light reasoning. */
const CALL_OUTPUT_TOKENS = 900

async function read(scope: KnowledgeSettingsScope): Promise<KnowledgeSettings> {
  const { db, cfg, host, tenantId, auth } = scope
  const reader = await currentReader(scope)
  const [features, { decidedBy }, usage, today, { calls, ...reading }] = await Promise.all([
    tenantFeatures(asAppDatabase(db), cfg, host, tenantId),
    featureStandingFor(asAppDatabase(db), cfg, host, FACTS, tenantId),
    summarizeUsage(db, tenantId, { from: new Date(Date.now() - SPEND_WINDOW_MS) }),
    knowledgeSpendToday(db, tenantId),
    countFactsReading(db, tenantId, reader?.using ?? null),
  ])
  const cost = (size: { calls: number; chunks: number }) =>
    reader &&
    estimateCostMicrocents(reader.chat.provider, reader.chat.model, {
      inputTokens: size.calls * CALL_OVERHEAD_TOKENS + size.chunks * CHUNK_TOKENS,
      outputTokens: size.calls * CALL_OUTPUT_TOKENS,
    })
  const extraction = usage.rows.filter(row => row.feature === KNOWLEDGE_USAGE_FEATURES.extraction)
  const priced = extraction.flatMap(row => row.costMicrocents ?? [])
  return {
    facts: {
      enabled: features.includes(FACTS),
      decidedBy,
      entityTypes: openEntityTypes(host.units, accessScopeOf(auth)).map(t => ({
        type: t.type,
        label: t.label,
        facts: Object.entries(t.facts.shape).map(([key, schema]) => ({
          key,
          description: (schema as { description?: string }).description ?? null,
        })),
      })),
      documents: {
        ...reading,
        unreadCostMicrocents: cost(calls.unread),
        allCostMicrocents: cost(calls.all),
      },
    },
    spend: {
      factsLast30DaysMicrocents:
        priced.length > 0 ? priced.reduce((sum, cost) => sum + cost, 0) : null,
      factsUnpricedCalls: extraction.reduce((sum, row) => sum + row.unpricedCalls, 0),
      knowledgeTodayMicrocents: today,
      dailyLimitUsd: cfg.KNOWLEDGE_TENANT_DAILY_COST_USD ?? null,
    },
  }
}

/** `GET /api/ai/knowledge`. */
export async function knowledgeSettingsAs(
  scope: KnowledgeSettingsScope
): Promise<KnowledgeSettings> {
  await admitOffered(scope)
  return read(scope)
}

/** `PUT /api/ai/knowledge/facts`: features ride the session, so every member's is asked again. */
export async function updateKnowledgeFactsAs(
  scope: KnowledgeSettingsScope & { defer: Defer; realtime: Realtime },
  enabled: boolean
): Promise<KnowledgeSettings> {
  await admitOffered(scope)
  const { db, cfg, host, tenantId, auth, defer, realtime } = scope
  const app = asAppDatabase(db)
  if (!(await setOrganisationFeature(app, cfg, host, FACTS, tenantId, enabled, auth.user.id))) {
    throw new ConflictError(
      'Whoever runs this app decides this for your organisation',
      ERROR_CODES.featureNotYoursToSet
    )
  }
  nudge(realtime, realtimeEvent('features.changed', tenantId))
  defer(() =>
    recordActivityAs(
      app,
      {
        tenantId,
        userId: auth.user.id,
        type: 'knowledge.facts.switched',
        subjectType: 'AiConfig',
        metadata: { enabled },
      },
      auth.actor
    )
  )
  return read(scope)
}

/**
 * `POST /api/ai/knowledge/facts/read`: read facts from the stored documents not read yet, or with
 * `again` from every one. The claim
 * is one statement, so the documents of a second request are none. Everything that would make each
 * reading give up (facts off, no chat model, no queue) is refused before anything is claimed.
 */
export async function readStoredDocumentsAs(
  scope: KnowledgeSettingsScope & { defer: Defer; jobs: ValidatedJobs | null | undefined },
  again = false
): Promise<KnowledgeSettings> {
  admit(scope)
  const { db, cfg, host, tenantId, auth, defer } = scope
  const app = asAppDatabase(db)
  if (!(await tenantFeatures(app, cfg, host, tenantId)).includes(FACTS)) {
    throw new NotFoundError('Facts are off', ERROR_CODES.featureDisabled)
  }
  const jobs = requireJobsQueue(scope.jobs)
  const reader = await currentReader(scope)
  if (!reader) throw new AiNotConfiguredError('chat')
  // With nothing to collect facts about, a reading would only be skipped.
  const collects = openEntityTypes(host.units, accessScopeOf(auth)).length > 0
  const claimed = collects ? await claimDocuments(db, tenantId, reader.using, { again }) : 0
  if (claimed > 0) {
    try {
      await enqueueJob(jobs, { type: 'knowledge.backfill', payload: { tenantId } })
    } catch (err) {
      await releaseClaims(db, tenantId)
      throw err
    }
    defer(() =>
      recordActivityAs(
        app,
        {
          tenantId,
          userId: auth.user.id,
          type: 'knowledge.facts.read_requested',
          subjectType: 'AiConfig',
          metadata: { documents: claimed, ...(again && { again }) },
        },
        auth.actor
      )
    )
  }
  return read(scope)
}
