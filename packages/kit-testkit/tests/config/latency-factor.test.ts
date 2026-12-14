/**
 * `latencyFactor()` (`packages/kit-testkit/src/setup/latency.ts`), the one scale `vitest.config.ts` puts on the
 * test, hook and teardown limits: the target's factor, raised by `TEST_LATENCY_FACTOR` on a slow
 * machine and never lowered by it.
 */

import { describe, expect, it } from 'vitest'
import { latencyFactor, SCAN_BASE_MS, SCAN_PER_FILE_MS, scanTimeout } from '../../src/setup/latency'

describe('latencyFactor: the one scale on every vitest time limit', () => {
  it('follows the target: 1 under postgres, 4 under neon, 12 on a gate branch', () => {
    expect(latencyFactor({})).toBe(1)
    expect(latencyFactor({ DATABASE_DRIVER: 'postgres' })).toBe(1)
    expect(latencyFactor({ DATABASE_DRIVER: 'neon' })).toBe(4)
    expect(latencyFactor({ TEST_DATABASE_EPHEMERAL: '1', DATABASE_DRIVER: 'neon' })).toBe(12)
  })

  it('TEST_LATENCY_FACTOR raises it on a slow machine', () => {
    expect(latencyFactor({ TEST_LATENCY_FACTOR: '4' })).toBe(4)
    expect(latencyFactor({ TEST_LATENCY_FACTOR: '2.5', DATABASE_DRIVER: 'postgres' })).toBe(2.5)
    expect(latencyFactor({ TEST_LATENCY_FACTOR: '6', DATABASE_DRIVER: 'neon' })).toBe(6)
  })

  it('never lowers it: a sandbox setting it keeps the gate branch at 12', () => {
    expect(latencyFactor({ TEST_LATENCY_FACTOR: '4', TEST_DATABASE_EPHEMERAL: '1' })).toBe(12)
    expect(latencyFactor({ TEST_LATENCY_FACTOR: '0.5' })).toBe(1)
  })

  it('an empty value is no override', () => {
    expect(latencyFactor({ TEST_LATENCY_FACTOR: '' })).toBe(1)
    expect(latencyFactor({ TEST_LATENCY_FACTOR: '  ' })).toBe(1)
  })

  it('anything but a positive number fails loudly', () => {
    for (const bad of ['fast', '0', '-2', 'Infinity', 'NaN']) {
      expect(() => latencyFactor({ TEST_LATENCY_FACTOR: bad })).toThrow(/TEST_LATENCY_FACTOR/)
    }
  })
})

describe('scanTimeout: a whole-tree scan’s limit grows with what it reads', () => {
  it('is a fixed part plus a part per file, so a larger app gets more time', () => {
    expect(scanTimeout(0, {})).toBe(SCAN_BASE_MS)
    expect(scanTimeout(1_000, {})).toBe(SCAN_BASE_MS + 1_000 * SCAN_PER_FILE_MS)
    expect(scanTimeout(10_000, {})).toBeGreaterThan(scanTimeout(1_000, {}))
  })

  it('scales with the latency factor, TEST_LATENCY_FACTOR included', () => {
    expect(scanTimeout(1_000, { TEST_LATENCY_FACTOR: '3' })).toBe(3 * scanTimeout(1_000, {}))
    expect(scanTimeout(1_000, { DATABASE_DRIVER: 'neon' })).toBe(4 * scanTimeout(1_000, {}))
  })

  it('stays tight for the kit: a scan of ~1 100 files has well under the 20 s process limit', () => {
    expect(scanTimeout(1_100, {})).toBeLessThan(20_000)
  })

  it('takes its own parts, and never a negative count', () => {
    expect(scanTimeout(100, {}, { base: 1_000, perFile: 1 })).toBe(1_100)
    expect(scanTimeout(-5, {})).toBe(SCAN_BASE_MS)
  })
})
