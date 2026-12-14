/**
 * The autonomy tier and the trifecta over this app's units, checked as `pnpm plugin check` checks
 * them (`toolProblems`, `@rocketflare/kit-tools/dev/tool-egress`): every installed unit's tool set
 * and chat's and the agents' whole sets are built by CALLING each `tools(ctx)` with the stub
 * context, every flag on, and judged, and, for a builder the stub could not call, its `defineTool`
 * calls are judged statically. A set that breaks the trifecta FAILS here and in `pnpm plugin
 * check`, and is refused at run time; an agent whose `maxAutonomy` is below what it is offered is a
 * warning, refused at run time if its loop really holds those tools. The rules themselves are
 * kit-ai's to test (`packages/kit-ai/tests/config/tool-governance.test.ts`).
 *
 * A kit check (the always tier): harm, it fails in every app.
 */

import path from 'node:path'
import { toolProblems } from '@rocketflare/kit-tools/dev/tool-egress'
import { describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { toolEgressApp } from '../../src/fixtures/tool-app'

const REPO = path.resolve(WEB_ROOT, '../..')

describe('the installed units', () => {
  it('fails every set that breaks the trifecta, and warns for an agent ceiling', async () => {
    const { governance } = await toolProblems(await toolEgressApp(), REPO)
    for (const p of governance.filter(p => p.severity === 'warn'))
      process.stderr.write(
        `⚠ [kit-check] tool-governance: ${p.id}: ${p.problem} (.claude/rules/kit/tools.md)\n`
      )
    const trifectas = governance
      .filter(p => p.severity === 'fail')
      .map(p => `${p.id}: ${p.problem} — ${p.file}. Fix: ${p.fix}`)
    expect(trifectas, trifectas.join('\n')).toEqual([])
  })
})
