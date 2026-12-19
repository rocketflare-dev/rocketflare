/**
 * "Test connection": one minimal, deliberately cheap call against a provider — a 10-token
 * completion for chat, one embedding for embeddings, one yes/no question for decisions, two short
 * documents for a reranker — resolved EXACTLY the way the runtime does
 * (`chatClientFromRow` / `embeddingsClientFromRow` / `rerankClientFromRow`), so a green test cannot mean something
 * different from a green chat. Tests either a saved row (`configId`, tenant-scoped) or an inline
 * candidate the admin has not saved yet. Nothing credential-shaped leaves this module: the verdict
 * is built from the normalised `AiError`, never the upstream body.
 */
import type {
  TestAiConfigRequest,
  TestAiConfigResponse,
} from '@rocketflare/kit-contracts/ai/config'
import { BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { and, eq } from 'drizzle-orm'
import type { AiConfig } from '../config'
import type { DecisionClient } from '../decisions/types'
import { createTypesafeClient } from '../decisions/typesafe'
import { type AiConfigRow, aiConfigs } from '../schema'
import { createChatClient, createEmbeddingsClient, type FetchLike } from './internal/client'
import type { AiInferenceDatabase } from './internal/database'
import { AiError, describeAiError, normalizeAiError } from './internal/errors'
import {
  createRerankClient,
  createWorkersAiRerankClient,
  type RerankClient,
  RerankError,
} from './internal/rerank'
import {
  chatClientFromRow,
  decisionsClientFromRow,
  embeddingsClientFromRow,
  rerankClientFromRow,
} from './internal/resolve'
import { providerSupportsScope } from './providers'
import type { ChatClient, EmbeddingsClient } from './types'

/** A test that hangs is worse than one that fails — the admin is watching a spinner. */
/**
 * The verdict's words: the usual description, and for a refused request (400) the provider's own
 * message after it, already redacted and capped by `normalizeAiError` — the hint alone ("the model
 * id is wrong") sends an admin the wrong way when the provider refused something else.
 */
function probeError(err: AiError): string {
  const described = describeAiError(err)
  return err.code === 'invalid_request' && err.status === 400 && err.message
    ? `${described} The provider said: ${err.message}`
    : described
}

export const PROBE_TIMEOUT_MS = 20_000
const PROBE_TEXT = 'ping'

interface Candidate {
  scope: AiConfigRow['scope']
  provider: AiConfigRow['provider']
  model: string
  chat?: ChatClient
  embeddings?: EmbeddingsClient
  decisions?: DecisionClient
  rerank?: RerankClient
}

/** The rerank probe: two short documents, one plainly closer — proves key, model and shape. */
const RERANK_PROBE = {
  query: 'What colour is the sky?',
  documents: ['The sky is blue on a clear day.', 'Invoices are due within thirty days.'],
}

/** A `RerankError` in the `AiError` vocabulary, so the verdict reads like every other test's. */
function rerankAiError(err: RerankError, provider: AiConfigRow['provider']): AiError {
  const code = err.code === 'rate_limited' ? 'rate_limit' : err.code
  return new AiError(code, provider, err.message, err.status)
}

/** The decisions probe: one cheap yes/no — enough to prove the key, the model id and the response shape. */
const DECISION_PROBE = {
  state: PROBE_TEXT,
  questions: {
    probe: { type: 'noul' as const, instructions: 'Is this text a greeting or a ping?' },
  },
}

async function candidateFor(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  input: TestAiConfigRequest,
  fetchImpl?: FetchLike
): Promise<Candidate> {
  if ('configId' in input) {
    const row = await db.query.aiConfigs.findFirst({
      where: and(eq(aiConfigs.id, input.configId), eq(aiConfigs.tenantId, tenantId)),
    })
    if (!row) throw new NotFoundError('AI config not found')
    if (row.scope === 'rerank') {
      return {
        scope: 'rerank',
        provider: row.provider,
        model: row.model,
        rerank: await rerankClientFromRow(row, cfg, platform, fetchImpl),
      }
    }
    if (row.scope === 'decisions') {
      return {
        scope: 'decisions',
        provider: row.provider,
        model: row.model,
        decisions: await decisionsClientFromRow(row, cfg, fetchImpl),
      }
    }
    return row.scope === 'chat'
      ? {
          scope: 'chat',
          provider: row.provider,
          model: row.model,
          chat: await chatClientFromRow(row, cfg, platform, fetchImpl),
        }
      : {
          scope: 'embeddings',
          provider: row.provider,
          model: row.model,
          embeddings: await embeddingsClientFromRow(row, cfg, platform, fetchImpl),
        }
  }
  if (!providerSupportsScope(input.provider, input.scope)) {
    throw new BadRequestError(
      `${input.provider} has no ${input.scope} adapter`,
      'provider_scope_unsupported'
    )
  }
  const common = {
    provider: input.provider,
    apiKey: input.apiKey,
    baseUrl: input.baseUrl,
    fetch: fetchImpl,
  }
  if (input.scope === 'rerank') {
    return {
      scope: 'rerank',
      provider: input.provider,
      model: input.model,
      rerank:
        input.provider === 'workers_ai'
          ? createWorkersAiRerankClient({ ai: platform.ai, model: input.model })
          : createRerankClient({
              baseUrl: input.baseUrl,
              model: input.model,
              apiKey: input.apiKey,
              fetch: fetchImpl,
            }),
    }
  }
  if (input.scope === 'decisions') {
    if (!input.apiKey) {
      throw new BadRequestError('A TypeSafe API key is required to test', 'api_key_required')
    }
    return {
      scope: 'decisions',
      provider: input.provider,
      model: input.model,
      decisions: createTypesafeClient({
        apiKey: input.apiKey,
        baseUrl: input.baseUrl,
        fetch: fetchImpl,
      }),
    }
  }
  return input.scope === 'chat'
    ? {
        scope: 'chat',
        provider: input.provider,
        model: input.model,
        chat: createChatClient({ ...common, ai: platform.ai }),
      }
    : {
        scope: 'embeddings',
        provider: input.provider,
        model: input.model,
        embeddings: createEmbeddingsClient({ ...common, model: input.model, ai: platform.ai }),
      }
}

/**
 * Run the probe. Never rejects with a provider failure — that IS the verdict. Only a 404 (unknown
 * config id) or 400 (unsupported scope) escapes, before anything is called.
 */
export async function testConfig(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  input: TestAiConfigRequest,
  options: { fetch?: FetchLike; timeoutMs?: number } = {}
): Promise<TestAiConfigResponse> {
  let candidate: Candidate
  try {
    candidate = await candidateFor(db, cfg, platform, tenantId, input, options.fetch)
  } catch (caught) {
    const err =
      caught instanceof RerankError
        ? rerankAiError(caught, 'configId' in input ? 'openai_compatible' : input.provider)
        : caught
    if (err instanceof AiError) {
      const provider = 'configId' in input ? err.provider : input.provider
      const model = 'configId' in input ? '' : input.model
      return {
        ok: false,
        latencyMs: 0,
        model,
        provider,
        error: describeAiError(err),
        code: err.code,
      }
    }
    throw err
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? PROBE_TIMEOUT_MS)
  const startedAt = Date.now()
  try {
    if (candidate.chat) {
      await candidate.chat.complete({
        model: candidate.model,
        maxTokens: 10,
        messages: [{ role: 'user', content: PROBE_TEXT }],
        cache: false,
        signal: controller.signal,
      })
    } else if (candidate.decisions) {
      await candidate.decisions.ask(DECISION_PROBE, {
        model: candidate.model,
        signal: controller.signal,
      })
    } else if (candidate.rerank) {
      const { results } = await candidate.rerank.rerank(
        RERANK_PROBE.query,
        RERANK_PROBE.documents,
        { signal: controller.signal }
      )
      if (results.length === 0) {
        throw new AiError('invalid_request', candidate.provider, 'The reranker scored nothing')
      }
    } else if (candidate.embeddings) {
      const [vector] = await candidate.embeddings.embed([PROBE_TEXT])
      if (!vector || vector.length !== candidate.embeddings.dimension) {
        throw new AiError(
          'invalid_request',
          candidate.provider,
          `Expected a ${candidate.embeddings.dimension}-dimension vector, got ${vector?.length ?? 0}`
        )
      }
    }
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      model: candidate.model,
      provider: candidate.provider,
    }
  } catch (err) {
    const normalised =
      err instanceof RerankError
        ? rerankAiError(err, candidate.provider)
        : normalizeAiError(err, candidate.provider)
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      model: candidate.model,
      provider: candidate.provider,
      error: probeError(normalised),
      code: normalised.code,
    }
  } finally {
    clearTimeout(timer)
  }
}
