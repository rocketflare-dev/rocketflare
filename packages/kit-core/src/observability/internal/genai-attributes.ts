/**
 * Every attribute name the app writes on a span, in ONE module. Three vocabularies, because
 * three kinds of backend read them:
 *
 * - **OpenTelemetry GenAI semantic conventions** (`gen_ai.*`, Development status) — the neutral
 *   core: operation, provider, model, token usage, finish reasons, tool name/id/arguments/result.
 * - **OpenInference** (`openinference.span.kind`, `input.value`, `llm.*`) — what Arize Phoenix
 *   renders its span tree from.
 * - **Langfuse aliases** (`langfuse.*`) — trace name, session, user, tags, observation type and
 *   level. Langfuse maps most `gen_ai.*` itself; the aliases cover what it does not.
 *
 * The GenAI names follow {@link GENAI_SEMCONV_VERSION}, pinned because the agent spans are still
 * "Development" upstream and may be renamed: every export says which version it speaks
 * (`schemaUrl`), and moving to a later one is a deliberate edit of this file, never a drift.
 *
 * A semconv rename is an edit here and nowhere else. Content (prompts, completions, tool I/O) is
 * NOT written at record time: `contentAttributes` adds it at export time, and only when
 * `OBSERVABILITY_CAPTURE_CONTENT` allows it, so the recorded span never has to be scrubbed.
 */
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import type { SpanAttributes, SpanKind } from './tracer'

/**
 * The OpenTelemetry semantic-conventions release the names below are checked against — its GenAI
 * agent spans (`invoke_agent`, `invoke_workflow`, `execute_tool`, `gen_ai.conversation.id`, the
 * `*_ref` content references) as published in `open-telemetry/semantic-conventions-genai`.
 */
export const GENAI_SEMCONV_VERSION = '1.45.0'
/** Sent as the OTLP scope's `schemaUrl`, so a backend knows which names it is reading. */
export const GENAI_SEMCONV_SCHEMA_URL = `https://opentelemetry.io/schemas/${GENAI_SEMCONV_VERSION}`

export const ATTR = {
  operationName: 'gen_ai.operation.name',
  providerName: 'gen_ai.provider.name',
  agentName: 'gen_ai.agent.name',
  requestModel: 'gen_ai.request.model',
  requestMaxTokens: 'gen_ai.request.max_tokens',
  responseModel: 'gen_ai.response.model',
  finishReasons: 'gen_ai.response.finish_reasons',
  inputTokens: 'gen_ai.usage.input_tokens',
  outputTokens: 'gen_ai.usage.output_tokens',
  cacheReadTokens: 'gen_ai.usage.cache_read.input_tokens',
  cacheWriteTokens: 'gen_ai.usage.cache_creation.input_tokens',
  inputMessages: 'gen_ai.input.messages',
  outputMessages: 'gen_ai.output.messages',
  toolName: 'gen_ai.tool.name',
  toolType: 'gen_ai.tool.type',
  toolCallId: 'gen_ai.tool.call.id',
  toolCallArguments: 'gen_ai.tool.call.arguments',
  toolCallResult: 'gen_ai.tool.call.result',
  conversationId: 'gen_ai.conversation.id',
  /** Absolute URIs to content kept elsewhere — here, the app's own `GET /api/traces/:id`. */
  inputMessagesRef: 'gen_ai.input.messages_ref',
  outputMessagesRef: 'gen_ai.output.messages_ref',

  sessionId: 'session.id',
  userId: 'user.id',
  environment: 'deployment.environment.name',
  errorType: 'error.type',

  tenantId: 'rocketflare.tenant_id',
  runId: 'rocketflare.run_id',
  /** Row-level security is on in this deployment (`tenantScopeMode`). */
  rlsEnabled: 'rocketflare.rls.enabled',
  /** Postgres was limiting this work to one organisation's rows when the span opened. */
  rlsScoped: 'rocketflare.rls.scoped',
  /** On the `run started` span: the run had not settled when this was exported. */
  runPending: 'rocketflare.run.pending',
  rfConversationId: 'rocketflare.conversation_id',
  eval: 'rocketflare.eval',
  feedbackRating: 'rocketflare.feedback.rating',
  feedbackTarget: 'rocketflare.feedback.target',
  provider: 'rocketflare.provider',
  /** On a model call made in a tool loop: numbers only, the last two estimated. */
  toolsHeld: 'rocketflare.tools.held',
  /** On a `load_tools` span: the names it loaded, each one the caller holds. */
  toolsLoaded: 'rocketflare.tools.loaded',
  /** On a `load_tools` span: how many names it was asked for that are on no card. */
  toolsNotFound: 'rocketflare.tools.not_found',
  toolsSent: 'rocketflare.tools.sent',
  toolDefinitionTokens: 'rocketflare.tools.definition_tokens',
  toolCardTokens: 'rocketflare.tools.card_tokens',
  tags: 'rocketflare.tags',
  decisionKey: 'rocketflare.decision.key',
  decisionMethod: 'rocketflare.decision.method',
  decisionQuestions: 'rocketflare.decision.questions',
  decisionQuestionsHash: 'rocketflare.decision.questions_hash',
  decisionMinConfidence: 'rocketflare.decision.min_confidence',
  decisionReplayed: 'rocketflare.decision.replayed',
  /** Who an outbound integration call ran as: the integration, the connection and whose it is. */
  integrationId: 'rocketflare.integration.id',
  integrationConnectionId: 'rocketflare.integration.connection_id',
  integrationConnectionOwner: 'rocketflare.integration.connection_owner',
  integrationActingAs: 'rocketflare.integration.acting_as',
  /**
   * The caller held a tool of this name, so the name is one the code or a connected service gave it. A
   * model may call one that does not exist, by any words it likes: such a span has no mark.
   */
  toolHeld: 'rocketflare.tool.held',
  /** The product of an integration that has several, or the short name of an MCP server an organisation added. */
  integrationProduct: 'rocketflare.integration.product',
  /** The received webhook delivery (`integration_inbox` row) a span worked on. */
  integrationInboxId: 'rocketflare.integration.inbox_id',
  integrationDeliveryId: 'rocketflare.integration.delivery_id',
  /** The `plugin_events` ids the delivery became, comma separated. */
  integrationEventIds: 'rocketflare.integration.event_ids',
  /** The declared outbound webhook (its key in the integration) a span sent for. */
  integrationOutboundKey: 'rocketflare.integration.outbound_key',
  /** A remote MCP server's call (integration `mcp`): which server the organisation added. */
  integrationMcpServerId: 'rocketflare.integration.mcp_server_id',

  oiSpanKind: 'openinference.span.kind',
  oiInputValue: 'input.value',
  oiInputMime: 'input.mime_type',
  oiOutputValue: 'output.value',
  oiOutputMime: 'output.mime_type',
  oiModelName: 'llm.model_name',
  oiPromptTokens: 'llm.token_count.prompt',
  oiCompletionTokens: 'llm.token_count.completion',
  oiTotalTokens: 'llm.token_count.total',
  oiToolName: 'tool.name',

  lfTraceName: 'langfuse.trace.name',
  lfTraceTags: 'langfuse.trace.tags',
  lfTraceInput: 'langfuse.trace.input',
  lfTraceOutput: 'langfuse.trace.output',
  lfSessionId: 'langfuse.session.id',
  lfUserId: 'langfuse.user.id',
  lfEnvironment: 'langfuse.environment',
  lfObservationType: 'langfuse.observation.type',
  lfObservationLevel: 'langfuse.observation.level',
  lfStatusMessage: 'langfuse.observation.status_message',
  lfObservationInput: 'langfuse.observation.input',
  lfObservationOutput: 'langfuse.observation.output',
  lfTraceMetadataPrefix: 'langfuse.trace.metadata.',
} as const

/**
 * `gen_ai.operation.name` per kind. `retrieval` is not (yet) in semconv; it is what Phoenix shows.
 * A job is `invoke_workflow`: the conventions' span for control flow the APPLICATION defines
 * (`chat.compact`, `document.index`), where `invoke_agent` is the one a model drives.
 */
const OPERATION: Record<SpanKind, string | undefined> = {
  agent: 'invoke_agent',
  llm: 'chat',
  tool: 'execute_tool',
  retrieval: 'retrieval',
  embedding: 'embeddings',
  job: 'invoke_workflow',
  span: undefined,
}

const OPENINFERENCE_KIND: Record<SpanKind, string> = {
  agent: 'AGENT',
  llm: 'LLM',
  tool: 'TOOL',
  retrieval: 'RETRIEVER',
  embedding: 'EMBEDDING',
  job: 'CHAIN',
  span: 'CHAIN',
}

const LANGFUSE_TYPE: Record<SpanKind, string> = {
  agent: 'agent',
  llm: 'generation',
  tool: 'tool',
  retrieval: 'retriever',
  embedding: 'embedding',
  job: 'span',
  span: 'span',
}

/** Our provider ids → `gen_ai.provider.name` well-known values (unknowns pass through). */
export function genAiProvider(provider: string): string {
  switch (provider) {
    case 'anthropic':
    case 'anthropic_compatible':
      return 'anthropic'
    case 'openai':
    case 'openai_compatible':
      return 'openai'
    case 'workers_ai':
      return 'cloudflare.workers_ai'
    default:
      return provider
  }
}

/** The span name semconv prescribes: `{operation} {target}`. */
export function spanNameFor(kind: SpanKind, target: string): string {
  const operation = OPERATION[kind]
  return operation ? `${operation} ${target}` : target
}

/** Attributes every span of a kind carries. */
export function kindAttributes(kind: SpanKind): SpanAttributes {
  return {
    [ATTR.operationName]: OPERATION[kind],
    [ATTR.oiSpanKind]: OPENINFERENCE_KIND[kind],
    [ATTR.lfObservationType]: LANGFUSE_TYPE[kind],
  }
}

export interface TraceContextAttrs {
  tenantId?: string
  userId?: string
  sessionId?: string
  runId?: string
  conversationId?: string
  eval?: boolean
}

/** Correlation attributes, put on EVERY span so a backend filtering one span still sees whose it is. */
export function contextAttributes(ctx: TraceContextAttrs): SpanAttributes {
  return {
    [ATTR.tenantId]: ctx.tenantId,
    [ATTR.userId]: ctx.userId,
    [ATTR.lfUserId]: ctx.userId,
    [ATTR.sessionId]: ctx.sessionId,
    [ATTR.lfSessionId]: ctx.sessionId,
    [ATTR.runId]: ctx.runId,
    [ATTR.rfConversationId]: ctx.conversationId,
    [ATTR.conversationId]: ctx.conversationId,
    [ATTR.eval]: ctx.eval ? true : undefined,
  }
}

/** What only the ROOT of a trace says: its name, tags and metadata. */
export function rootAttributes(params: {
  name: string
  tags?: string[]
  metadata?: Record<string, string | number | boolean | undefined>
}): SpanAttributes {
  const attrs: SpanAttributes = {
    [ATTR.agentName]: params.name,
    [ATTR.lfTraceName]: params.name,
    [ATTR.lfTraceTags]: params.tags?.length ? params.tags : undefined,
    [ATTR.tags]: params.tags?.length ? params.tags : undefined,
  }
  for (const [key, value] of Object.entries(params.metadata ?? {})) {
    if (value === undefined) continue
    attrs[`${ATTR.lfTraceMetadataPrefix}${key}`] =
      typeof value === 'string' ? value.slice(0, 200) : value
    attrs[`rocketflare.${key}`] = typeof value === 'string' ? value.slice(0, 200) : value
  }
  return attrs
}

/** A model call: request/response model, provider, usage (cache tokens separate), finish reason. */
export function generationAttributes(params: {
  model: string
  provider: string
  usage?: TokenUsage
  maxTokens?: number
  stopReason?: string
  tools?: { held: number; sent: number; definitionTokens: number; cardTokens: number }
}): SpanAttributes {
  const usage = params.usage
  const total = usage
    ? usage.inputTokens +
      usage.outputTokens +
      (usage.cacheReadTokens ?? 0) +
      (usage.cacheWriteTokens ?? 0)
    : undefined
  return {
    [ATTR.providerName]: genAiProvider(params.provider),
    [ATTR.provider]: params.provider,
    [ATTR.requestModel]: params.model,
    [ATTR.responseModel]: params.model,
    [ATTR.requestMaxTokens]: params.maxTokens,
    [ATTR.finishReasons]: params.stopReason ? [params.stopReason] : undefined,
    [ATTR.inputTokens]: usage?.inputTokens,
    [ATTR.outputTokens]: usage?.outputTokens,
    [ATTR.cacheReadTokens]: usage?.cacheReadTokens,
    [ATTR.cacheWriteTokens]: usage?.cacheWriteTokens,
    [ATTR.oiModelName]: params.model,
    [ATTR.oiPromptTokens]: usage?.inputTokens,
    [ATTR.oiCompletionTokens]: usage?.outputTokens,
    [ATTR.oiTotalTokens]: total,
    [ATTR.toolsHeld]: params.tools?.held,
    [ATTR.toolsSent]: params.tools?.sent,
    [ATTR.toolDefinitionTokens]: params.tools?.definitionTokens,
    [ATTR.toolCardTokens]: params.tools?.cardTokens,
  }
}

export function toolAttributes(params: {
  name: string
  toolCallId?: string
  held?: boolean
}): SpanAttributes {
  return {
    ...(params.held && { [ATTR.toolHeld]: true }),
    [ATTR.toolName]: params.name,
    [ATTR.toolType]: 'function',
    [ATTR.toolCallId]: params.toolCallId,
    [ATTR.oiToolName]: params.name,
  }
}

/**
 * An outbound integration call: which integration and connection, whose connection it is
 * (`org` | `user:<id>`) and whom it acted as (`person` | `system:<unit>` | `act_as:<id>`). The
 * tenant, the acting person and the run ride on every span already (`contextAttributes`).
 */
export function integrationAttributes(params: {
  integrationId: string
  connectionId: string
  ownerType: 'org' | 'user'
  ownerUserId: string | null
  actingAs: string
  /** The remote MCP server a connection of the `mcp` integration belongs to. */
  mcpServerId?: string | null
}): SpanAttributes {
  return {
    [ATTR.integrationId]: params.integrationId,
    [ATTR.integrationConnectionId]: params.connectionId,
    [ATTR.integrationConnectionOwner]:
      params.ownerType === 'user' ? `user:${params.ownerUserId}` : 'org',
    [ATTR.integrationActingAs]: params.actingAs,
    ...(params.mcpServerId ? { [ATTR.integrationMcpServerId]: params.mcpServerId } : {}),
  }
}

/** A `ctx.decide` call: which question set, which engine, how sure the least sure answer was. */
export function decisionAttributes(params: {
  key: string
  method?: string
  provider?: string
  model?: string
  questions: number
  questionsHash: string
  minConfidence?: number
  replayed?: boolean
}): SpanAttributes {
  return {
    [ATTR.decisionKey]: params.key,
    [ATTR.decisionMethod]: params.method,
    [ATTR.decisionQuestions]: params.questions,
    [ATTR.decisionQuestionsHash]: params.questionsHash,
    [ATTR.decisionMinConfidence]: params.minConfidence,
    [ATTR.decisionReplayed]: params.replayed,
    [ATTR.provider]: params.provider,
    [ATTR.requestModel]: params.model,
  }
}

export function embeddingAttributes(params: {
  model: string
  provider: string
  count: number
}): SpanAttributes {
  return {
    [ATTR.providerName]: genAiProvider(params.provider),
    [ATTR.provider]: params.provider,
    [ATTR.requestModel]: params.model,
    [ATTR.oiModelName]: params.model,
    'rocketflare.embeddings.count': params.count,
  }
}

/** A reranker call (`rerank <model>`): the model and how many candidates it scored. */
export function rerankAttributes(params: { model: string; candidates: number }): SpanAttributes {
  return {
    [ATTR.requestModel]: params.model,
    [ATTR.oiModelName]: params.model,
    'rocketflare.rerank.candidates': params.candidates,
  }
}

/**
 * What the retrieval span says about reranking: whether it ran, on which model, how long it took
 * and — when it did not — why (`not_configured`, `disabled`, `too_few`, `timeout`, `error`).
 */
export function rerankOutcomeAttributes(outcome: {
  applied: boolean
  model?: string
  reason?: string
  latencyMs?: number
  dropped?: number
}): SpanAttributes {
  const out: SpanAttributes = { 'rocketflare.rerank.applied': outcome.applied }
  if (outcome.model) out['rocketflare.rerank.model'] = outcome.model
  if (outcome.reason) out['rocketflare.rerank.skipped'] = outcome.reason
  if (outcome.latencyMs !== undefined) out['rocketflare.rerank.latency_ms'] = outcome.latencyMs
  if (outcome.dropped) out['rocketflare.rerank.below_min_score'] = outcome.dropped
  return out
}

/** Status in the backends' own words — Langfuse reads a level, everyone reads the OTLP status. */
export function errorAttributes(message: string | undefined, type?: string): SpanAttributes {
  return {
    [ATTR.lfObservationLevel]: 'ERROR',
    [ATTR.lfStatusMessage]: message?.slice(0, 500),
    [ATTR.errorType]: type ?? 'error',
  }
}

/** Longest content string exported or stored; the rest is cut and marked. */
export const CONTENT_MAX_CHARS = 32_000

export function contentString(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (text === undefined) return ''
  return text.length > CONTENT_MAX_CHARS
    ? `${text.slice(0, CONTENT_MAX_CHARS)}… [truncated ${text.length - CONTENT_MAX_CHARS} chars]`
    : text
}

/**
 * The content half, added at EXPORT time: OpenInference `input.value`/`output.value` on every span
 * (Phoenix renders them, Langfuse maps them), the structured `gen_ai.*` form on model and tool
 * spans, and — for Langfuse only — the observation/trace input and output aliases.
 */
export function contentAttributes(
  kind: SpanKind,
  content: { input?: unknown; output?: unknown },
  options: {
    root: boolean
    langfuse: boolean
    /** The span's URL in the app's own trace store, when the store holds its content too. */
    ref?: string
  }
): SpanAttributes {
  const input = content.input === undefined ? undefined : contentString(content.input)
  const output = content.output === undefined ? undefined : contentString(content.output)
  const attrs: SpanAttributes = {
    [ATTR.oiInputValue]: input,
    [ATTR.oiInputMime]: input === undefined ? undefined : mimeOf(content.input),
    [ATTR.oiOutputValue]: output,
    [ATTR.oiOutputMime]: output === undefined ? undefined : mimeOf(content.output),
  }
  if (kind === 'llm') {
    attrs[ATTR.inputMessages] = input
    attrs[ATTR.outputMessages] = output
    if (options.ref) {
      attrs[ATTR.inputMessagesRef] = input === undefined ? undefined : options.ref
      attrs[ATTR.outputMessagesRef] = output === undefined ? undefined : options.ref
    }
  } else if (kind === 'tool') {
    attrs[ATTR.toolCallArguments] = input
    attrs[ATTR.toolCallResult] = output
  }
  if (options.langfuse) {
    attrs[ATTR.lfObservationInput] = input
    attrs[ATTR.lfObservationOutput] = output
    if (options.root) {
      attrs[ATTR.lfTraceInput] = input
      attrs[ATTR.lfTraceOutput] = output
    }
  }
  return attrs
}

function mimeOf(value: unknown): string {
  return typeof value === 'string' ? 'text/plain' : 'application/json'
}
