/**
 * `RunEngine` over the `AGENT_RUN_WORKFLOW` Workflow binding, and the deployment's version id over
 * `CF_VERSION_METADATA`. The binding already has the neutral shape (`create`, `createBatch`,
 * `get(id)` → `status` / `terminate` / `sendEvent`), so the member IS the binding: nothing is
 * wrapped, and a test's `RecordingWorkflow` behind the binding records every call. The only file
 * that reads either binding for the kit; kit code holds `platform.runs` / `platform.versionId`.
 */
import type { RunEngine } from '@rocketflare/kit-core/platform/types'

/** The bindings this file reads. */
export interface RunBindings {
  AGENT_RUN_WORKFLOW?: Workflow
  CF_VERSION_METADATA?: { id: string }
}

/**
 * The run engine, or `null` without the binding (a toml without `[[workflows]]`, a test env without
 * it): starting a run is then a 503 `agent_runs_not_configured` before any write, and every
 * best-effort call on an instance (wake, terminate, status) is skipped, as it always was.
 */
export function cloudflareRuns(env: RunBindings): RunEngine | null {
  return env.AGENT_RUN_WORKFLOW ?? null
}

/** The deployed code version's id (`[version_metadata]`), or `null` without the binding. */
export function cloudflareVersionId(env: RunBindings): string | null {
  return env.CF_VERSION_METADATA?.id ?? null
}
