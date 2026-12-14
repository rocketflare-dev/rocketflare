/**
 * The platform conformance suites over an app's OWN platform: the kit's proof of its Cloudflare
 * platform runs in the kit alone (`apps/web/tests/kit-only/platform/`), because no app choice can
 * fail it; an app whose `src/kit.ts` builds another platform (`<name>Platform(…)`, kit-tools'
 * `platformOf`) collects `checks/platform/` in its always tier, and that check runs every suite over
 * the implementations the app hands in (`TestApp.platform`, `tests/test-app.ts`). A suite the app
 * hands nothing for fails, naming it: an unproven capability of a swapped platform is harm.
 */
import { describe, it } from 'vitest'
import { type AiImplementation, describeAi } from './platform/ai'
import { type ConverterImplementation, describeConverter } from './platform/converter'
import { describeEmail, type EmailImplementation } from './platform/email'
import { describeJobs, type JobsImplementation } from './platform/jobs'
import { describeLimits, type LimitsImplementation } from './platform/limits'
import { describeMailer, type MailerImplementation } from './platform/mailer'
import { describeRealtime, type RealtimeImplementation } from './platform/realtime'
import { describeRuns, type RunsImplementation } from './platform/runs'
import { describeStorage, type StorageImplementation } from './platform/storage'
import { describeSwitches, type SwitchesImplementation } from './platform/switches'

type OneOrMore<T> = T | readonly T[]

/**
 * What an app with its own platform hands the test kit: one implementation (or more) a suite, or
 * `null` for a capability its platform does not offer (the app's statement; no suite runs).
 */
export interface PlatformImplementations {
  readonly ai?: OneOrMore<AiImplementation> | null
  readonly converter?: OneOrMore<ConverterImplementation> | null
  readonly email?: OneOrMore<EmailImplementation> | null
  readonly jobs?: OneOrMore<JobsImplementation> | null
  readonly limits?: OneOrMore<LimitsImplementation> | null
  readonly mailer?: OneOrMore<MailerImplementation> | null
  readonly realtime?: OneOrMore<RealtimeImplementation> | null
  readonly runs?: OneOrMore<RunsImplementation> | null
  readonly storage?: OneOrMore<StorageImplementation> | null
  readonly switches?: OneOrMore<SwitchesImplementation> | null
}

export type PlatformSuite = keyof PlatformImplementations

const SUITES: { [K in PlatformSuite]-?: (implementation: never) => void } = {
  ai: describeAi,
  converter: describeConverter,
  email: describeEmail,
  jobs: describeJobs,
  limits: describeLimits,
  mailer: describeMailer,
  realtime: describeRealtime,
  runs: describeRuns,
  storage: describeStorage,
  switches: describeSwitches,
}

/** Every platform suite, in order. */
export const PLATFORM_SUITES = Object.keys(SUITES).sort() as PlatformSuite[]

/**
 * The suites the app handed implementations for (`run`), the ones it said its platform does not
 * offer (`none`: `null`), and the ones it said nothing of (`missing`).
 */
export function platformSuitesOf(implementations: PlatformImplementations): {
  run: { suite: PlatformSuite; implementations: readonly unknown[] }[]
  none: PlatformSuite[]
  missing: PlatformSuite[]
} {
  const run: { suite: PlatformSuite; implementations: readonly unknown[] }[] = []
  const none: PlatformSuite[] = []
  const missing: PlatformSuite[] = []
  for (const suite of PLATFORM_SUITES) {
    const given = implementations[suite]
    if (given === null) none.push(suite)
    else if (given === undefined) missing.push(suite)
    else {
      const list: readonly unknown[] = Array.isArray(given) ? given : [given]
      if (list.length) run.push({ suite, implementations: list })
      else missing.push(suite)
    }
  }
  return { run, none, missing }
}

/**
 * Registers every platform suite over the app's implementations, and one failing test per suite it
 * handed none for. `platform` is the factory `src/kit.ts` names, for the messages.
 */
export function describeAppPlatform(
  platform: string,
  implementations: PlatformImplementations | null
): void {
  const { run, missing } = platformSuitesOf(implementations ?? {})
  for (const { suite, implementations: list } of run) {
    for (const implementation of list) SUITES[suite](implementation as never)
  }
  if (!missing.length) return
  describe(`the platform conformance suites over ${platform}`, () => {
    for (const suite of missing) {
      it(`${suite}: an implementation is handed in`, () => {
        throw new Error(
          `src/kit.ts builds ${platform}, not the kit's Cloudflare platform, and hands the test kit ` +
            `no ${suite} implementation: add \`platform\` to tests/test-app.ts, answering ` +
            `{ ${suite}: … } (packages/kit-testkit/src/conformance/platform/${suite}.ts says what ` +
            `an implementation is), so its conformance suite runs over your platform, or ` +
            `{ ${suite}: null } when your platform offers no ${suite}.`
        )
      })
    }
  })
}
