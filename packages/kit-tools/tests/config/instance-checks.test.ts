/**
 * The instance-check scanner's rules (`src/checks/instance-checks.ts`): what counts as a name-only
 * check, and a gate list read against a tree (a scaffold file the app removed drops its entry). The
 * scan over a checkout is a kit check, `packages/kit-testkit/checks/config/instance-checks.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  gatesByPath,
  NAME_ONLY_CHECK,
  nameOnlyChecks,
  uncommented,
} from '../../src/checks/instance-checks'

describe('a name-only check', () => {
  it('finds the trap it guards against, not one named in a comment', () => {
    const sample = uncommented(`const ok = can('delete', 'Document') // can('update', 'File')`)
    expect([...sample.matchAll(NAME_ONLY_CHECK)].map(m => `${m[2]} ${m[3]}`)).toEqual([
      'delete Document',
    ])
  })
})

describe('over a tree', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'instance-checks-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  write('apps/web/src/ui/Runs.tsx', "if (can('create', 'AgentRun')) offer()\n")
  write('apps/web/src/plugins/x/ui/Page.tsx', "if (can('create', 'AgentRun')) offer()\n")
  write('apps/web/src/ui/Docs.tsx', "if (can('read', 'Document')) list()\n")

  it('lists the conditional pairs of the app, never a plugin folder', () => {
    expect(nameOnlyChecks(root, { AgentRun: ['create'] })).toEqual([
      'apps/web/src/ui/Runs.tsx: create AgentRun',
    ])
  })

  it('reads a gate only while its file exists', () => {
    const gates = gatesByPath(
      {
        'apps/web/src/ui/Runs.tsx: create AgentRun': 'why',
        'apps/web/src/ui/pages/agents/HomeRuns.tsx: create AgentRun': 'why',
      },
      root
    )
    expect([...gates.keys()]).toEqual(['apps/web/src/ui/Runs.tsx: create AgentRun'])
  })
})
