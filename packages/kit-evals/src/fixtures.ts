/**
 * One isolated world per case: a fresh tenant and owner, a session cookie, the case's context
 * documents ingested through the real `ingestText`, the `--provider`'s `ai_configs` row when it is
 * not the platform tier, and — with `--model` — an `agent_models` row pinning the prompt keys the
 * target uses. A tenant per case is what makes retrieval honest: the
 * model can only find what THIS case put there, and nothing a previous case left behind.
 *
 * Rows are left in the test database, as the test suites leave theirs (`.claude/rules/kit/testing.md`).
 */

import { ingestText } from '@rocketflare/kit-ai/knowledge/documents/ingest'
import { contextualizeDocument } from '@rocketflare/kit-ai/knowledge/documents/internal/contextualize'
import { agentModels, documents, messages } from '@rocketflare/kit-ai/schema'
import type { EvalCase } from '@rocketflare/kit-contracts/ai/evals'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import type { Corpus } from './corpus'
import {
  EVAL_CONTEXT,
  EVAL_MODEL,
  EVAL_PROVIDER,
  EVAL_RERANK,
  EVAL_TENANT,
  evalConfig,
  evalWorkerEnv,
} from './env'
import { useEmbeddings, useProvider, useRerank } from './providers'

export const evalDb = () => setupTestDatabase()

export interface CaseWorld {
  db: ReturnType<typeof setupTestDatabase>
  env: TestEnv
  cfg: ReturnType<typeof evalConfig>
  tenantId: string
  tenantName: string
  userId: string
  cookie: Record<string, string>
}

/**
 * A fresh tenant and owner for the case. With `EVAL_TENANT=<slug>` (and `DATABASE_URL` at a LOCAL
 * copy of real data) the case joins that existing tenant as a new owner instead, so a suite can be
 * run over real rows; the case adds to that tenant only its own owner, the run's provider and
 * model rows and its context documents (.claude/skills/rf-evals/reference.md).
 */
async function caseTenant(db: ReturnType<typeof setupTestDatabase>) {
  const slug = EVAL_TENANT
  if (!slug) return createTestTenantWithUser(db, 'owner')
  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug))
  if (!tenant) throw new Error(`EVAL_TENANT: no tenant "${slug}" in this database`)
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant.id, 'owner')
  return { user, tenant }
}

export async function caseWorld(
  evalCase: EvalCase,
  promptKeys: readonly string[]
): Promise<CaseWorld> {
  const db = evalDb()
  const env = evalWorkerEnv()
  const cfg = evalConfig(env)
  const { user, tenant } = await caseTenant(db)
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  await useProvider(db, cfg, tenant.id, EVAL_PROVIDER, EVAL_MODEL)
  if (EVAL_MODEL) {
    await db
      .insert(agentModels)
      .values(promptKeys.map(promptKey => ({ tenantId: tenant.id, promptKey, model: EVAL_MODEL })))
  }
  for (const doc of evalCase.context) {
    await ingestText(
      db,
      cfg,
      testPlatform(env),
      { tenantId: tenant.id, userId: user.id, title: doc.title, text: doc.text },
      { jobs: testPlatform(env).jobs, units: testHost.units, contracts: testHost.contracts }
    )
  }
  return {
    db,
    env,
    cfg,
    tenantId: tenant.id,
    tenantName: tenant.name,
    userId: user.id,
    cookie,
  }
}

/** Seed a conversation's earlier turns, oldest first, one second apart so ordering is stable. */
export async function seedHistory(
  world: CaseWorld,
  conversationId: string,
  history: EvalCase['messages']
): Promise<void> {
  if (history.length === 0) return
  const start = Date.now() - history.length * 1000 - 1000
  await world.db.insert(messages).values(
    history.map((m, i) => ({
      tenantId: world.tenantId,
      conversationId,
      role: m.role,
      content: m.content,
      createdAt: new Date(start + i * 1000),
    }))
  )
}

/** A corpus ingested into one tenant, shared by every case in the process that asks about it. */
export interface CorpusWorld extends CaseWorld {
  corpus: Corpus
  /** `documents.id` → the corpus doc id, and back. */
  docIdOf: Map<string, string>
  documentIdOf: Map<string, string>
}

const corpusWorlds = new Map<string, Promise<CorpusWorld>>()

/**
 * Ingest `corpus` once per process (memoised by name) through the real `ingestText` — an
 * `origin: integration` document marked as a plugin's sync would be — with a REAL
 * embedder (`useEmbeddings`) and the `--rerank` reranker (`useRerank`), each document back-dated to its front-matter `date` so "when was this
 * written" reads true. Every case then runs in this tenant: a corpus is too big to re-ingest per
 * case, and its cases only read it. A document that fails to index fails the world — a corpus with
 * a hole scores a regression that is not one.
 */
export function corpusWorld(corpus: Corpus, promptKeys: readonly string[]): Promise<CorpusWorld> {
  const existing = corpusWorlds.get(corpus.name)
  if (existing) return existing
  const world = (async () => {
    const db = evalDb()
    const env = evalWorkerEnv()
    const cfg = evalConfig(env)
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    await useProvider(db, cfg, tenant.id, EVAL_PROVIDER, EVAL_MODEL)
    await useEmbeddings(db, cfg, tenant.id)
    await useRerank(db, cfg, tenant.id, EVAL_RERANK)
    if (EVAL_CONTEXT)
      await setTenantOverride(db, testHost.contracts, 'knowledge-context', tenant.id, true, user.id)
    // `--context` situates passages with the target model too.
    const keys = EVAL_CONTEXT ? [...new Set([...promptKeys, 'knowledge-context'])] : promptKeys
    if (EVAL_MODEL && keys.length > 0) {
      await db
        .insert(agentModels)
        .values(keys.map(promptKey => ({ tenantId: tenant.id, promptKey, model: EVAL_MODEL })))
    }
    const docIdOf = new Map<string, string>()
    const documentIdOf = new Map<string, string>()
    for (const doc of corpus.docs) {
      const { document } = await ingestText(
        db,
        cfg,
        testPlatform(env),
        {
          tenantId: tenant.id,
          userId: user.id,
          title: doc.title,
          text: doc.text,
          source: doc.source,
          contentType: 'text/markdown',
          // What `@rocketflare/kit-sdk/knowledge` `ingestDocument` sets for a plugin's sync: the facts read from an
          // `integration` document carry that (weaker) trust.
          origin: doc.origin,
        },
        { jobs: testPlatform(env).jobs, units: testHost.units, contracts: testHost.contracts }
      )
      if (document.status !== 'indexed') {
        throw new Error(
          `corpus ${corpus.name}: ${doc.id} did not index (${document.status}: ${document.error ?? 'queued'})`
        )
      }
      const written = new Date(`${doc.date}T09:00:00Z`)
      await db
        .update(documents)
        .set({ createdAt: written, updatedAt: written, writtenAt: written })
        .where(and(eq(documents.id, document.id), eq(documents.tenantId, tenant.id)))
      docIdOf.set(document.id, doc.id)
      documentIdOf.set(doc.id, document.id)
    }
    // `--context`: the queued `document.contextualize` jobs run here, before any case reads.
    if (EVAL_CONTEXT) {
      for (const [documentId, docId] of docIdOf) {
        const report = await contextualizeDocument(db, cfg, testPlatform(env), testHost, {
          tenantId: tenant.id,
          documentId,
        })
        if (report.status !== 'contextualized' || report.written < report.pending) {
          throw new Error(
            `corpus ${corpus.name}: ${docId} was not contextualised (${report.status}${report.reason ? `: ${report.reason}` : ''}, ${report.written}/${report.pending})`
          )
        }
      }
    }
    return {
      db,
      env,
      cfg,
      tenantId: tenant.id,
      tenantName: tenant.name,
      userId: user.id,
      cookie,
      corpus,
      docIdOf,
      documentIdOf,
    }
  })()
  corpusWorlds.set(corpus.name, world)
  return world
}
