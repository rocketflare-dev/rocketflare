/**
 * `pnpm web agent:replay` runs the agent registry under plain Node through tsx — so nothing
 * the registry imports may reach `cloudflare:workers` (the Workflow class, the Durable Object),
 * which exists only inside workerd. That is an import-graph property no type check sees; loading
 * the script is the proof. `--help` exits before any database is touched.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'

const WEB = fileURLToPath(new URL('../../..', import.meta.url))

describe('agent:replay script', () => {
  it('imports under Node and prints its usage', () => {
    const run = spawnSync('pnpm', ['exec', 'tsx', 'scripts/agent-replay.ts', '--help'], {
      cwd: WEB,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: '' },
    })
    expect(run.stderr).toContain('usage: pnpm web agent:replay')
    expect(run.stderr).not.toMatch(/cloudflare:workers|ERR_/)
    expect(run.status).toBe(2)
  })

  // The usage errors come from the app's agents and the environment, before any database opens.
  it('refuses an agent the app does not install, and a missing database, with exit 2', () => {
    const replay = (args: string[], env: Record<string, string>) =>
      spawnSync('pnpm', ['exec', 'tsx', 'scripts/agent-replay.ts', ...args], {
        cwd: WEB,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      })
    const unknown = replay(['no-such-agent'], { DATABASE_URL: '' })
    expect(unknown.stderr).toContain('Unknown agent "no-such-agent"')
    expect(unknown.status).toBe(2)
    const keys = /^agents: (.*)$/m.exec(unknown.stderr)?.[1]?.split(', ').filter(Boolean) ?? []
    expect([...keys].sort()).toEqual([...agentDirectory.keys()].sort())
    // An app with no agent at all (every example removed) never gets as far as the database.
    const [installed] = keys
    if (installed === undefined) return
    const noDatabase = replay([installed], { DATABASE_URL: '' })
    expect(noDatabase.stderr).toContain('No DATABASE_URL')
    expect(noDatabase.status).toBe(2)
  })
})
