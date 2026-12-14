/**
 * Every tool this app's units offer answers `egress`, checked as `pnpm plugin check` checks it
 * (`toolProblems`, `@rocketflare/kit-tools/dev/tool-egress`): each unit's `tools(ctx)` is CALLED
 * with a stub context and `egress` is read off the values it returns, so an `as Tool` cast cannot
 * hide a missing answer, unioned with a static read of every unit's `defineTool` calls for a
 * builder that queries before it builds. `egress` is required: a tool without an answer FAILS
 * here, `pnpm plugin check` fails it too, and the runtime refuses it. The check itself is kit-ai's
 * to test (`packages/kit-ai/tests/config/tool-egress.test.ts`).
 *
 * A kit check (the always tier): harm, it fails in every app.
 */

import path from 'node:path'
import { toolProblems } from '@rocketflare/kit-tools/dev/tool-egress'
import { describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { toolEgressApp } from '../../src/fixtures/tool-app'

const REPO = path.resolve(WEB_ROOT, '../..')

describe('egress value check', () => {
  it('fails every installed tool without an egress answer, read as values and statically', async () => {
    const { egress, unreadable } = await toolProblems(await toolEgressApp(), REPO)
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
})
