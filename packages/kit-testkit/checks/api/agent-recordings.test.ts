/**
 * The agents' version check over the app's recorded runs
 * (`../../src/conformance/agent-recordings.ts`), a kit check: an agent changed without a
 * `meta.version` bump breaks a run in flight. App input: `agentRecordings` in
 * `apps/web/src/kit-checks.ts` (the folders, default `tests/agent-recordings`).
 */
import { describeAgentRecordings } from '../../src/conformance/agent-recordings'
import { kitCheckInput } from '../../src/fixtures/kit-checks'

describeAgentRecordings(await kitCheckInput('agentRecordings'))
