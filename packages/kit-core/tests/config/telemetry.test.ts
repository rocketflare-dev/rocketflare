/**
 * The app's telemetry beside the kit's (`observability/telemetry.ts`), no database:
 *
 * - with none, every tracer and logger is exactly the kit's: `tracerFor` is still the no-op with
 *   no sink, and `loggerOptionsFor` has no transmit;
 * - with one, its span sink joins the tracer's sinks, is told which tracer it is, and receives each
 *   finished span; a sink that throws is logged, never thrown, and the kit's sinks still get theirs;
 * - its log transmit receives every line at or above its level, from the root logger and its
 *   children, under pino's browser build (the Worker's), which this file loads in place of Node's.
 */

import { loadConfig } from '@kit-app/config'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { blankAsUnset, optionalBoolean } from '../../src/config/build'
import type { RecordedSpan } from '../../src/observability/internal/recorder'
import { noopTracer } from '../../src/observability/internal/tracer'
import { tracerFor, withAgentTrace } from '../../src/observability/internal/tracing'
import { createLogger, loggerFor, loggerOptionsFor } from '../../src/observability/logger'
import type { Telemetry, TraceOrigin } from '../../src/observability/telemetry'

// The Worker bundles pino's browser build, where `browser.transmit` lives; Node's ignores it.
vi.mock('pino', async () => {
  // @ts-expect-error pino ships no types for its browser build
  const browser = await import('pino/browser.js')
  return { default: browser.default ?? browser }
})

const cfg = () =>
  loadConfig(createTestEnv({ LANGFUSE_PUBLIC_KEY: '', LANGFUSE_SECRET_KEY: '', LOG_LEVEL: 'info' }))

/** A telemetry whose sink records the origins it was asked for and the spans it was handed. */
function recordingTelemetry() {
  const origins: TraceOrigin[] = []
  const spans: RecordedSpan[] = []
  const telemetry: Telemetry = {
    spanSink: origin => {
      origins.push(origin)
      return async batch => void spans.push(...batch)
    },
  }
  return { telemetry, origins, spans }
}

describe('with no telemetry, the kit is unchanged', () => {
  it('tracerFor is the no-op without a sink, and without an origin the telemetry is not asked', () => {
    const { telemetry, origins } = recordingTelemetry()
    expect(tracerFor(cfg())).toBe(noopTracer)
    expect(tracerFor(cfg(), { telemetry: null, origin: { kind: 'request' } })).toBe(noopTracer)
    expect(tracerFor(cfg(), { telemetry })).toBe(noopTracer)
    expect(origins).toEqual([])
  })

  it('a sink the telemetry declines (null) leaves the no-op', () => {
    const telemetry: Telemetry = { spanSink: () => null }
    expect(tracerFor(cfg(), { telemetry, origin: { kind: 'job' } })).toBe(noopTracer)
  })

  it('loggerOptionsFor carries no transmit, with no telemetry or with one that has none', () => {
    const plain = loggerOptionsFor(cfg(), { handler: 'queue' })
    expect(plain).not.toHaveProperty('transmit')
    expect(loggerOptionsFor(cfg(), { handler: 'queue' }, {})).toEqual(plain)
    expect(loggerOptionsFor(cfg(), { handler: 'queue' }, null)).toEqual(plain)
  })
})

describe('the app span sink', () => {
  it('joins the sinks, is told the origin, and receives each finished span', async () => {
    const { telemetry, origins, spans } = recordingTelemetry()
    const kitSpans: RecordedSpan[] = []
    const origin: TraceOrigin = { kind: 'agent-step', remoteParentSpanId: 'a'.repeat(16) }
    const tracer = tracerFor(cfg(), {
      store: async batch => void kitSpans.push(...batch),
      telemetry,
      origin,
    })
    await withAgentTrace('probe', { tracer }, async trace => {
      trace.span({ name: 'lookup', kind: 'tool' }).end()
    })
    await tracer.flush()

    expect(origins).toEqual([origin])
    expect(spans.map(s => s.name).sort()).toEqual(kitSpans.map(s => s.name).sort())
    expect(spans).toHaveLength(2)
  })

  it('is enough on its own: with no OTLP backend and no store, the tracer records for it', async () => {
    const { telemetry, spans } = recordingTelemetry()
    const tracer = tracerFor(cfg(), { telemetry, origin: { kind: 'request' } })
    expect(tracer.enabled).toBe(true)
    await withAgentTrace('alone', { tracer }, async () => 'ok')
    await tracer.flush()
    expect(spans).toHaveLength(1)
  })

  it('throwing is logged, not thrown, and the kit’s own sink still gets the batch', async () => {
    const kitSpans: RecordedSpan[] = []
    const warn = vi.fn()
    const tracer = tracerFor(cfg(), {
      logger: { warn, debug: vi.fn() },
      store: async batch => void kitSpans.push(...batch),
      telemetry: {
        spanSink: () => async () => {
          throw new Error('vendor down')
        },
      },
      origin: { kind: 'job' },
    })
    await withAgentTrace('probe', { tracer }, async () => 'ok')
    await expect(tracer.flush()).resolves.toBeUndefined()
    expect(kitSpans).toHaveLength(1)
    expect(warn).toHaveBeenCalled()
  })
})

describe('the app log transmit', () => {
  // The browser build writes its lines through `console`.
  const write = vi.fn()
  beforeEach(() => {
    write.mockReset()
    vi.spyOn(console, 'log').mockImplementation(write)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('receives every line at or above its level, from the root logger and its children', () => {
    const sent: { level: string; messages: unknown[]; bindings: unknown[] }[] = []
    const telemetry: Telemetry = {
      logTransmit: {
        level: 'info',
        send: (level, event) => {
          sent.push({ level, messages: event.messages, bindings: event.bindings })
        },
      },
    }
    const logger = loggerFor(cfg(), { handler: 'queue' }, telemetry)
    logger.debug('below the level')
    logger.info({ jobs: 2 }, 'processing')
    logger.child({ job: 'j1' }).warn('slow')

    expect(sent.map(s => [s.level, s.messages.at(-1)])).toEqual([
      ['info', 'processing'],
      ['warn', 'slow'],
    ])
    expect(sent[1]?.bindings).toEqual([
      expect.objectContaining({ env: 'development', handler: 'queue' }),
      { job: 'j1' },
    ])
  })

  it('without one, nothing is transmitted (createLogger as before)', () => {
    const logger = createLogger(loggerOptionsFor(cfg()))
    expect(() => logger.info('plain')).not.toThrow()
    expect(write).toHaveBeenCalledOnce()
  })
})

describe('the config var helpers an app slice uses', () => {
  it('blankAsUnset reads a blank string as unset; optionalBoolean reads the off words', () => {
    const shape = z.object({ KEY: blankAsUnset(z.string().min(1)), ON: optionalBoolean(true) })
    expect(shape.parse({ KEY: '  ', ON: '' })).toEqual({ KEY: undefined, ON: true })
    expect(shape.parse({ KEY: 'k', ON: 'off' })).toEqual({ KEY: 'k', ON: false })
    expect(shape.parse({ ON: 'false' }).ON).toBe(false)
    expect(shape.parse({ ON: 'yes' }).ON).toBe(true)
  })
})
