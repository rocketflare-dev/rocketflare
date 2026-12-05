/**
 * The app's own telemetry beside the kit's: one more span sink for each tracer the kit makes, and
 * one more destination for every log line. The kit always records to its own two sinks (the OTLP
 * exporter when a backend is configured, the `ai_spans` store) and logs through pino; an app that
 * ships its spans and logs to a vendor of its own adds that vendor HERE, with no change to a
 * package.
 *
 * It travels on the invocation's platform (`platform.telemetry`), which the app builds in
 * `src/kit.ts` (`kit.platform`), so a request, a queue batch, a cron tick, an inbound message and
 * every step of an agent run carry the same choice without a global: absent (or `null`), every
 * tracer and logger is exactly the kit's, and nothing extra is built.
 *
 * The database's statements are the other half of a vendor's picture: `openDatabase`'s
 * `instrument` option (`@rocketflare/kit-core/db/client`, `DatabaseInstrumentation`) hands each
 * driver's own client to the app's hook, in `kit.database`.
 */

import type { RecordedSpan, SpanSink } from './internal/recorder'
import type { LogTransmit } from './logger'

export type { RecordedSpan, SpanSink }

/**
 * Which tracer the kit is making, so the app's sink can choose what it takes:
 *
 * - `request`: a request's (`/api/*`, `/mcp/*`): chat turns, tool calls, retrieval.
 * - `job`: one queue job's.
 * - `agent-step`: one durable step of an agent run (`execute#N`), made inside the step. Its top
 *   span's parent is the run's root span, which is recorded later, in another invocation
 *   (`remoteParentSpanId`): a sink that nests the step's spans under a span of its own (the
 *   step's) drops that parent.
 * - `agent-run`: the run's own spans, recorded outside any step's work: `run started` at the
 *   first claim and the run's root span when it settles, both under the run's derived trace id.
 */
export interface TraceOrigin {
  readonly kind: 'request' | 'job' | 'agent-step' | 'agent-run'
  /** `agent-step` only: the run's root span id, recorded in another invocation. */
  readonly remoteParentSpanId?: string
}

/**
 * The app's telemetry for one invocation (`platform.telemetry`). Both members are optional; each
 * is consulted where the kit makes a tracer or a logger, never per span or per line.
 */
export interface Telemetry {
  /**
   * One more sink for the tracer the kit is making now, or null for none. Called when the tracer
   * is made, so the sink may capture what is active then (its own request or step span). It
   * receives each finished span as the kit's sinks do: content only when
   * `OBSERVABILITY_CAPTURE_CONTENT` is on (a sink that must never hold content drops `content`).
   * A sink that throws is logged, never rethrown.
   */
  spanSink?(origin: TraceOrigin): SpanSink | null | undefined
  /**
   * One more destination for every log line at or above its level, on the Worker (pino's browser
   * build, `browser.transmit`): the root loggers of a request, a queue batch, a cron tick, an
   * inbound message and an agent run, and every child of them.
   */
  readonly logTransmit?: LogTransmit
}
