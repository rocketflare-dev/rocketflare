/**
 * The tracing seams every AI entry point uses: `withAgentTrace(name, ctx, fn)` brackets one
 * agent run step / chat turn / AI job as a span and makes it ACTIVE (`context.ts`); the model
 * client wrapper that makes every call a `chat <model>` child of it is kit-ai's
 * (`@rocketflare/kit-ai/models/internal/tracing`, `traceChatClient`). Tool, retrieval and
 * embeddings spans nest under the active span on their own. `tracerFor(cfg, { store })` is the
 * switch: a recorder with the OTLP exporter when a backend is configured (`exporterSettings`) and
 * the `ai_spans` store when a database is, plus the app's own sink when its telemetry gives one
 * (`platform.telemetry`, `../telemetry.ts`); the no-op when there is none.
 */
import type { CoreConfig } from '../../config'
import { scopedTenantOf, tenantScopeMode } from '../../db/client'
import type { Logger } from '../logger'
import { createOtlpExporter, type OtlpProtocol } from '../otlp-fetch'
import type { Telemetry, TraceOrigin } from '../telemetry'
import { withActiveSpan } from './context'
import { ATTR } from './genai-attributes'
import { createTracer, type SpanSink } from './recorder'
import { noopTracer, type TraceHandle, type TraceParams, type Tracer } from './tracer'

export type ObservabilityPreset = 'langfuse' | 'phoenix' | 'generic'

export interface ExporterSettings {
  preset: ObservabilityPreset
  endpoint: string
  protocol: OtlpProtocol
  headers: Record<string, string>
}

/**
 * `OTEL_EXPORTER_OTLP_HEADERS` as the OTel spec defines it: `k=v` pairs separated by commas, values
 * URL-encoded. A malformed pair is dropped rather than failing config — tracing never breaks the app.
 */
export function parseOtlpHeaders(value: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const pair of (value ?? '').split(',')) {
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const key = pair.slice(0, eq).trim().toLowerCase()
    let raw = pair.slice(eq + 1).trim()
    try {
      raw = decodeURIComponent(raw)
    } catch {
      // Not encoded after all; keep it verbatim.
    }
    if (key && raw) headers[key] = raw
  }
  return headers
}

/** Which preset applies: the explicit one, else Langfuse when its keys exist, else generic. */
export function observabilityPreset(cfg: CoreConfig): ObservabilityPreset {
  if (cfg.OBSERVABILITY_PRESET) return cfg.OBSERVABILITY_PRESET
  return cfg.LANGFUSE_PUBLIC_KEY && cfg.LANGFUSE_SECRET_KEY ? 'langfuse' : 'generic'
}

/**
 * Where, how and with which headers to export — or `null` for "record locally only". The preset
 * fills what the backend needs so a deployment sets as little as possible:
 * - `langfuse`: endpoint defaults to `<LANGFUSE_BASE_URL>/api/public/otel`; Basic auth from the
 *   EXISTING `LANGFUSE_PUBLIC_KEY`/`SECRET_KEY` plus `x-langfuse-ingestion-version: 4`, so an existing
 *   Langfuse deployment migrates with no new secret. Without both keys there is nothing to authenticate as.
 * - `phoenix`: endpoint required (`http://localhost:6006` for the docker image); protobuf by default.
 * - `generic`: endpoint required; headers exactly as given.
 * Explicit `OTEL_EXPORTER_OTLP_HEADERS` win over preset headers of the same name.
 */
export function exporterSettings(cfg: CoreConfig): ExporterSettings | null {
  const preset = observabilityPreset(cfg)
  const explicit = parseOtlpHeaders(cfg.OTEL_EXPORTER_OTLP_HEADERS)
  if (preset === 'langfuse') {
    if (!cfg.LANGFUSE_PUBLIC_KEY || !cfg.LANGFUSE_SECRET_KEY) return null
    return {
      preset,
      endpoint:
        cfg.OTEL_EXPORTER_OTLP_ENDPOINT ??
        `${cfg.LANGFUSE_BASE_URL.replace(/\/+$/, '')}/api/public/otel`,
      protocol: cfg.OTEL_EXPORTER_OTLP_PROTOCOL ?? 'http/json',
      headers: {
        authorization: `Basic ${btoa(`${cfg.LANGFUSE_PUBLIC_KEY}:${cfg.LANGFUSE_SECRET_KEY}`)}`,
        'x-langfuse-ingestion-version': '4',
        ...explicit,
      },
    }
  }
  if (!cfg.OTEL_EXPORTER_OTLP_ENDPOINT) return null
  return {
    preset,
    endpoint: cfg.OTEL_EXPORTER_OTLP_ENDPOINT,
    protocol:
      cfg.OTEL_EXPORTER_OTLP_PROTOCOL ?? (preset === 'phoenix' ? 'http/protobuf' : 'http/json'),
    headers: explicit,
  }
}

/** `true` when spans leave the Worker for a backend (the local store is independent of this). */
export function isTracingEnabled(cfg: CoreConfig): boolean {
  return exporterSettings(cfg) !== null
}

/** The trace in the configured backend, from `OBSERVABILITY_TRACE_URL`; null when unset. */
export function traceUrlFor(cfg: CoreConfig, traceId: string): string | null {
  return cfg.OBSERVABILITY_TRACE_URL
    ? cfg.OBSERVABILITY_TRACE_URL.replace('{traceId}', traceId)
    : null
}

export interface TracerForOptions {
  fetch?: typeof fetch
  logger?: Pick<Logger, 'warn' | 'debug'>
  /** The `ai_spans` sink (`databaseSpanStore` / `ownConnectionSpanStore`); omitted → export only. */
  store?: SpanSink | null
  /**
   * The app's telemetry (`platform.telemetry`, `../telemetry`): its `spanSink(origin)` joins the
   * sinks, beside the two above and unchanged by them. Consulted only with `origin` given.
   */
  telemetry?: Telemetry | null
  /**
   * The database handle the traced work uses, asked as each span opens (a request's becomes its
   * organisation's once it has signed in): says whether row-level security held it.
   */
  db?: () => object | undefined
  /** Which tracer this is, for the app's `spanSink`. */
  origin?: TraceOrigin
}

/** A per-request / per-step tracer over whichever sinks are available; the no-op when none is. */
export function tracerFor(cfg: CoreConfig, options: TracerForOptions = {}): Tracer {
  const sinks: SpanSink[] = []
  const settings = exporterSettings(cfg)
  if (settings) {
    sinks.push(
      createOtlpExporter({
        endpoint: settings.endpoint,
        headers: settings.headers,
        protocol: settings.protocol,
        langfuse: settings.preset === 'langfuse',
        // The stored copy outlives nothing the backend has, but it is the one a person with
        // access can open from the span — and only when the store keeps the content at all.
        ...(options.store &&
          cfg.OBSERVABILITY_CAPTURE_CONTENT && {
            contentRefBase: `${cfg.APP_URL.replace(/\/$/, '')}/api/traces`,
          }),
        resource: {
          serviceName: cfg.APP_NAME,
          serviceVersion: cfg.RELEASE_VERSION,
          environment: cfg.LANGFUSE_TRACING_ENVIRONMENT ?? cfg.APP_ENV,
        },
        fetch: options.fetch,
        logger: options.logger,
      })
    )
  }
  if (options.store) sinks.push(options.store)
  const appSink = options.origin && options.telemetry?.spanSink?.(options.origin)
  if (appSink) sinks.push(appSink)
  if (sinks.length === 0) return noopTracer
  const rlsEnabled = tenantScopeMode(cfg) === 'enforce'
  return createTracer({
    sinks,
    attributes: () => {
      const db = options.db?.()
      return {
        [ATTR.rlsEnabled]: rlsEnabled,
        ...(db && { [ATTR.rlsScoped]: scopedTenantOf(db) !== undefined }),
      }
    },
    captureContent: cfg.OBSERVABILITY_CAPTURE_CONTENT,
    logger: options.logger,
  })
}

export interface AgentTraceContext extends Omit<TraceParams, 'name'> {
  tracer: Tracer
}

/**
 * Run `fn` inside one span named for `name` (`invoke_agent <name>` unless `spanName` overrides it),
 * ACTIVE for everything `fn` does, so tools, retrieval and embeddings nest under it. The handle is
 * passed so the body can wrap its client with `traceChatClient`. Output is recorded on success, the
 * error on failure (then rethrown).
 */
export async function withAgentTrace<T>(
  name: string,
  ctx: AgentTraceContext,
  fn: (trace: TraceHandle) => Promise<T>
): Promise<T> {
  const { tracer, ...params } = ctx
  const trace = tracer.startTrace({ name, ...params })
  if (!tracer.enabled) return fn(trace)
  try {
    const output = await withActiveSpan(trace, () => fn(trace))
    trace.end({ output })
    return output
  } catch (error) {
    trace.end({ error })
    throw error
  }
}
