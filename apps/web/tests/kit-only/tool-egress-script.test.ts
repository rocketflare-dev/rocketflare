/**
 * The kit's `apps/web/scripts/tool-egress.ts` runs under plain Node through tsx and prints one JSON
 * document: the same tools the app's units offer in-process. Kit-only: the script is the kit's
 * scaffold; the egress check over an app is a kit check (`packages/kit-testkit/checks/config/tool-egress.test.ts`).
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { toolEgressReport } from '@rocketflare/kit-tools/dev/tool-egress'
import { describe, expect, it } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'
import { kit } from '@/kit'

const WEB = fileURLToPath(new URL('../..', import.meta.url))

describe('the tool egress report script', () => {
  it('runs under plain Node through tsx and prints one JSON document', async () => {
    const run = spawnSync('pnpm', ['exec', 'tsx', 'scripts/tool-egress.ts'], {
      cwd: WEB,
      encoding: 'utf8',
    })
    expect(run.status, run.stderr).toBe(0)
    const report = JSON.parse(run.stdout) as { tools: { tool: string }[]; unreadable: unknown[] }
    // The same tools the app's units offer in-process.
    const inProcess = await toolEgressReport({
      units: kit.units,
      contracts: kit.contracts,
      config: kit.config,
      agents: agentDirectory,
    })
    expect(report.tools.map(t => t.tool).sort()).toEqual(inProcess.tools.map(t => t.tool).sort())
  })

  it('carries what each integration a unit declares says of itself', async () => {
    const integration = { id: 'acme', title: 'Acme', tools: () => [] }
    const report = await toolEgressReport({
      units: [...kit.units, { id: 'acme', kind: 'plugin', integrations: [integration] } as never],
      contracts: kit.contracts,
      config: kit.config,
      agents: agentDirectory,
    })
    expect(report.integrations.filter(i => i.unit === 'acme')).toEqual([
      expect.objectContaining({ id: 'acme', icon: false, unexplained: ['Acme'], error: null }),
    ])
  })
})
