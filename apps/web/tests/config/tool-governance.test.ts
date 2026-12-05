/**
 * The autonomy tier and the trifecta over this app's units, checked as `pnpm plugin check` checks
 * them (`toolProblems`, `@rocketflare/kit-tools/dev/tool-egress`): every installed unit's tool set
 * and chat's and the agents' whole sets are built by CALLING each `tools(ctx)` with the stub
 * context, every flag on, and judged, and, for a builder the stub could not call, its `defineTool`
 * calls are judged statically. A set that breaks the trifecta FAILS here and in `pnpm plugin
 * check`, and is refused at run time; an agent whose `maxAutonomy` is below what it is offered is a
 * warning, refused at run time if its loop really holds those tools. The rules themselves are
 * kit-ai's to test (`packages/kit-ai/tests/config/tool-governance.test.ts`).
 */

import { fileURLToPath } from 'node:url'
import { toolProblems } from '@rocketflare/kit-tools/dev/tool-egress'
import { describe, expect, it } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'
import { kit } from '@/kit'

const REPO = fileURLToPath(new URL('../../../..', import.meta.url))

describe('the installed units', () => {
  it('fails every set that breaks the trifecta, and warns for an agent ceiling', async () => {
    const { governance } = await toolProblems(
      { units: kit.units, contracts: kit.contracts, config: kit.config, agents: agentDirectory },
      REPO
    )
    for (const p of governance.filter(p => p.severity === 'warn'))
      process.stderr.write(`warn: ${p.id}: ${p.problem} (.claude/rules/kit/tools.md)\n`)
    const trifectas = governance
      .filter(p => p.severity === 'fail')
      .map(p => `${p.id}: ${p.problem} — ${p.file}. Fix: ${p.fix}`)
    expect(trifectas, trifectas.join('\n')).toEqual([])
  })
})
