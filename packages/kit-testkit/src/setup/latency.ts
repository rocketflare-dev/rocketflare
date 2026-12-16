/**
 * How much every vitest time limit scales on this target (`vitest.config.ts` — the ONE place
 * timeouts scale). Computed from the target: 1 locally under `postgres`, 4 under `neon` through
 * the local proxy, 12 on a real Neon gate branch (`TEST_DATABASE_EPHEMERAL=1`).
 *
 * `TEST_LATENCY_FACTOR` raises it for a slow MACHINE rather than a slow link — a coding sandbox
 * whose agent runs one test by hand, outside the gate, on a fraction of a laptop's CPU. It never
 * lowers it: the effective factor is the larger of the two, so a sandbox setting it cannot shorten
 * the gate's 12. Anything but a positive finite number throws, so a typo cannot silently leave a
 * slow machine on the base limit. Pure.
 */
export function latencyFactor(env: Record<string, string | undefined>): number {
  const computed = env.TEST_DATABASE_EPHEMERAL === '1' ? 12 : env.DATABASE_DRIVER === 'neon' ? 4 : 1
  const raw = env.TEST_LATENCY_FACTOR?.trim()
  if (!raw) return computed
  const override = Number(raw)
  if (!Number.isFinite(override) || override <= 0) {
    throw new Error(`TEST_LATENCY_FACTOR must be a positive number, got '${raw}'`)
  }
  return Math.max(computed, override)
}

/**
 * The base time limits, before `latencyFactor`: 20 s a test, 30 s a hook, 10 s a teardown.
 * Vitest's own 5 s and 10 s failed tests on time alone whenever the machine was busy (several
 * checkouts' test runs at once, the build beside the suite); a test that waits on something is
 * found by timing it alone (over 1 s on an idle machine is a defect to fix), not by a tight limit.
 */
export const BASE_TEST_TIMEOUT_MS = 20_000
export const BASE_HOOK_TIMEOUT_MS = 30_000
export const BASE_TEARDOWN_TIMEOUT_MS = 10_000
/**
 * How long Testing Library's `findBy…` and `waitFor` wait (its own default is 1 s): 5 s, times
 * `latencyFactor`. A lazy page's chunk took over 1 s to load beside other checkouts' runs.
 */
export const BASE_ASYNC_UTIL_TIMEOUT_MS = 5_000

/** `scanTimeout`'s fixed part: the run's own start (a parser loaded, the list read). */
export const SCAN_BASE_MS = 5_000
/** `scanTimeout`'s part per file scanned: about ten times a file's parse on a laptop. */
export const SCAN_PER_FILE_MS = 10

/**
 * The time limit for a test that scans the whole tree (every source file, a parse each): a fixed
 * part plus a part per file scanned, times `latencyFactor(env)`. A fixed limit fails a large app,
 * or a slow 2-vCPU runner, on time alone; this one grows with what the scan reads and still
 * catches a scan that slows per file (the kit's ~1 100 files take under 1 s on a laptop against a
 * 16 s limit). Pass the number of files the test reads. Pure.
 */
export function scanTimeout(
  files: number,
  env: Record<string, string | undefined>,
  { base = SCAN_BASE_MS, perFile = SCAN_PER_FILE_MS }: { base?: number; perFile?: number } = {}
): number {
  return Math.ceil((base + perFile * Math.max(0, files)) * latencyFactor(env))
}
