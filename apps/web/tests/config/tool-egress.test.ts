/**
 * Every tool this app's units offer answers `egress`, checked as `pnpm plugin check` checks it
 * (`toolProblems`, `@rocketflare/kit-tools/dev/tool-egress`): each unit's `tools(ctx)` is CALLED
 * with a stub context and `egress` is read off the values it returns, so an `as Tool` cast cannot
 * hide a missing answer, unioned with a static read of every unit's `defineTool` calls for a
 * builder that queries before it builds. `egress` is required: a tool without an answer FAILS the
 * gate here, `pnpm plugin check` fails it too, and the runtime refuses it. The check itself is
 * kit-ai's to test (`packages/kit-ai/tests/config/tool-egress.test.ts`).
 */

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { toolEgressReport, toolProblems } from '@rocketflare/kit-tools/dev/tool-egress'
import { describe, expect, it } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'
import { kit } from '@/kit'

const WEB = fileURLToPath(new URL('../..', import.meta.url))
const REPO = fileURLToPath(new URL('../../../..', import.meta.url))

/** The app as its `scripts/tool-egress.ts` hands it to the report. */
const app = () => ({
  units: kit.units,
  contracts: kit.contracts,
  config: kit.config,
  agents: agentDirectory,
})

describe('egress value check', () => {
  it('fails every installed tool without an egress answer, read as values and statically', async () => {
    const { egress, unreadable } = await toolProblems(app(), REPO)
    // Straight to stderr, not console.warn: Vitest drops a passing test's console output under
    // its agent reporter, so a coding agent running the gate would never see the notes.
    for (const u of unreadable) {
      process.stderr.write(
        `note: ${u.kind} ${u.unit}: tools(ctx) could not be called (${u.error}), so its tools ` +
          'were read from its defineTool calls\n'
      )
    }
    const problems = egress.map(p => `${p.id}: ${p.problem} — ${p.file}. Fix: ${p.fix}`)
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('runs under plain Node through tsx and prints one JSON document', async () => {
    const run = spawnSync('pnpm', ['exec', 'tsx', 'scripts/tool-egress.ts'], {
      cwd: WEB,
      encoding: 'utf8',
    })
    expect(run.status, run.stderr).toBe(0)
    const report = JSON.parse(run.stdout) as { tools: { tool: string }[]; unreadable: unknown[] }
    // The same tools the app's units offer in-process.
    const inProcess = await toolEgressReport(app())
    expect(report.tools.map(t => t.tool).sort()).toEqual(inProcess.tools.map(t => t.tool).sort())
  })
})
