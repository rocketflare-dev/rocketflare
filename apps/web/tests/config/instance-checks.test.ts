/**
 * The instance trap, closed by a scan: CASL answers a NAME-only check ("may this role update
 * `AgentRun`?") "yes" whenever SOME rule could match, so on a subject whose rules may carry a
 * condition a name-only check is a GATE at most — the decision about one record is an instance
 * check (`can(action, instanceOf(type, row))`) or the rules as SQL (`rulesToSql`).
 *
 * Every name-only check in `src/` on an (action, subject) pair the matrix check lets a condition
 * limit (`CONDITIONAL_ACTIONS`) is listed below, each a gate in front of the instance or SQL check
 * named beside it. A new one fails here until it is shown to be a gate: write the instance check
 * instead, or add it with the check behind it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONDITIONAL_ACTIONS } from '@/permissions'
import { fileOf } from '../../../../scripts/lib/kit-files.mjs'
import { listPackages } from '../../../../scripts/lib/source-roots.mjs'

const REPO = path.join(import.meta.dirname, '../../../..')
const SRC = path.join(REPO, 'apps/web/src')

/**
 * `file: action Subject` → the check behind the gate. A kit file is named by package and subpath,
 * an app file by its path (`scripts/lib/kit-files.mjs`), so an entry holds wherever the file is.
 */
const GATES: Record<string, string> = {
  'kit-agents/services/agents/run-reads: read AgentRun':
    'requireRun → canSeeRun (instance); listRuns → visibleRunsSql (rulesToSql)',
  'kit-agents/services/agents/run-stream: read AgentRun': 'the run handed in was loaded by loadRun',
  'kit-agents/services/agents/asks: update AgentRun': 'answerInterrupt → canSeeRun / canAnswerRun',
  'kit-agents/services/agents/asks: read AgentRun': 'listInterruptInbox → visibleRunsSql',
  'kit-agents/services/agents/triggers: create AgentRun':
    'the instance check beside it (runToStart)',
  'kit-agents/services/agents/run-actions: read AgentRun': 'agentsOpenTo → create on runToStart',
  'kit-agents/services/agents/run-actions: create AgentRun': 'startRun/startRunBatch → runToStart',
  'kit-agents/services/agents/run-actions: update AgentRun': 'cancelRunAs/steerRun → canActOnRun',
  'kit-agents/services/agents/stats: read AgentRun': 'visibleRunsSql',
  'kit-agents/services/agents/home: read AgentRun': 'visibleRunsSql',
  'apps/web/src/ui/pages/agents/HomeRuns.tsx: create AgentRun':
    'the agent offered comes from GET /api/agents, already narrowed by create on the instance',
}

const CHECK =
  /\b(?:can|cannot|assertCan|guardPermission|requesterCan|memberCan)\s*\(([^()]*?)['"](manage|create|read|update|delete)['"]\s*,\s*['"](\w+)['"]\s*\)/g

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === 'plugins' ? [] : walk(full)
    return /\.(ts|tsx)$/.test(name) ? [full] : []
  })
}

/** Comments out, so a check named in prose is not counted. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

/** `GATES` with each file as a repo-relative path. */
const gates = () =>
  Object.keys(GATES).map(entry => {
    const at = entry.lastIndexOf(': ')
    return `${fileOf(entry.slice(0, at))}${entry.slice(at)}`
  })

/** `src/` and every kit package that has its own folder. */
const roots = () => [
  SRC,
  ...listPackages(REPO, { kinds: ['kit'] }).map(p => path.join(REPO, p.dir, 'src')),
]

function nameOnlyChecks(): string[] {
  const found = new Set<string>()
  for (const file of roots().flatMap(walk)) {
    const rel = path.relative(REPO, file).split(path.sep).join('/')
    for (const m of code(readFileSync(file, 'utf8')).matchAll(CHECK)) {
      const [, , action, subject] = m as unknown as [string, string, string, string]
      const conditional = (CONDITIONAL_ACTIONS as Record<string, readonly string[]>)[subject]
      if (conditional?.includes(action)) found.add(`${rel}: ${action} ${subject}`)
    }
  }
  return [...found].sort()
}

describe('a name-only check on a conditional pair is a gate', () => {
  it('lists every one, each with the instance or SQL check behind it', () => {
    expect(nameOnlyChecks()).toEqual(gates().sort())
  })

  it('finds the trap it guards against', () => {
    const sample = code(`const ok = can('delete', 'Document') // can('update', 'File')`)
    expect([...sample.matchAll(CHECK)].map(m => `${m[2]} ${m[3]}`)).toEqual(['delete Document'])
  })
})
