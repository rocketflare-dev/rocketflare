/**
 * The instance-check scanner (`instance-checks`, a kit check). CASL answers a NAME-only check ("may
 * this role update `AgentRun`?") "yes" whenever SOME rule could match, so on a subject whose rules
 * may carry a condition a name-only check is a GATE at most — the decision about one record is an
 * instance check (`can(action, instanceOf(type, row))`) or the rules as SQL (`rulesToSql`).
 *
 * The scan lists every name-only check in the app's `src/` and the kit packages' `src/` on an
 * (action, subject) pair the matrix lets a condition limit (`conditional`, kit-core's
 * `CONDITIONAL_ACTIONS`), as `'<repo path>: <action> <Subject>'`. Each must be a listed gate in
 * front of the instance or SQL check named beside it: the kit's in `KIT_GATES`, an app's in its
 * `kit-checks.ts` (`instanceCheckGates`). The check that runs it is
 * `packages/kit-testkit/checks/config/instance-checks.test.ts`; its rules,
 * `packages/kit-tools/tests/config/instance-checks.test.ts`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileOf } from '../repository/kit-files.mjs'
import { listPackages } from '../repository/source-roots.mjs'

/**
 * The kit's gates: `file: action Subject` → the check behind the gate. A kit file is named by
 * package and subpath, an app file by its path (`../repository/kit-files.mjs`), so an entry holds
 * wherever the file is. An entry for a scaffold file (the app's to rewrite or remove) is checked
 * only while the file exists, and in an app an entry that no longer matches is a warning.
 */
export const KIT_GATES: Readonly<Record<string, string>> = {
  'kit-agents/runs/run-reads: read AgentRun':
    'requireRun → canSeeRun (instance); listRuns → visibleRunsSql (rulesToSql)',
  'kit-agents/runs/run-stream: read AgentRun': 'the run handed in was loaded by loadRun',
  'kit-agents/interrupts/asks: update AgentRun': 'answerInterrupt → canSeeRun / canAnswerRun',
  'kit-agents/interrupts/asks: read AgentRun': 'listInterruptInbox → visibleRunsSql',
  'kit-agents/runs/internal/triggers: create AgentRun': 'the instance check beside it (runToStart)',
  'kit-agents/runs/run-actions: read AgentRun': 'agentsOpenTo → create on runToStart',
  'kit-agents/runs/run-actions: create AgentRun': 'startRun/startRunBatch → runToStart',
  'kit-agents/runs/run-actions: update AgentRun': 'cancelRunAs/steerRun → canActOnRun',
  'kit-agents/runs/stats: read AgentRun': 'visibleRunsSql',
  'kit-agents/runs/home: read AgentRun': 'visibleRunsSql',
  'apps/web/src/ui/pages/agents/HomeRuns.tsx: create AgentRun':
    'the agent offered comes from GET /api/agents, already narrowed by create on the instance',
  'apps/web/src/ui/pages/agents/AgentsPage.tsx: create AgentRun':
    'hides Run only; the agents listed come from GET /api/agents, already narrowed by create on the instance',
  'apps/web/src/ui/pages/agents/AgentPage.tsx: create AgentRun':
    'hides Run only; the agent comes from GET /api/agents, already narrowed by create on the instance',
}

/** A name-only check: `can('update', 'AgentRun')` and its spellings. */
export const NAME_ONLY_CHECK =
  /\b(?:can|cannot|assertCan|guardPermission|requesterCan|memberCan)\s*\(([^()]*?)['"](manage|create|read|update|delete)['"]\s*,\s*['"](\w+)['"]\s*\)/g

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === 'plugins' ? [] : walk(full)
    return /\.(ts|tsx)$/.test(name) ? [full] : []
  })
}

/** Comments out, so a check named in prose is not counted. */
export const uncommented = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

/** The files scanned: the app's `src/` (not its plugin folders) and every kit package's `src/`. */
export function instanceCheckFiles(repoRoot: string): string[] {
  return [
    path.join(repoRoot, 'apps/web/src'),
    ...listPackages(repoRoot, { kinds: ['kit'] }).map(p => path.join(repoRoot, p.dir, 'src')),
  ].flatMap(walk)
}

/** Every name-only check on a conditional pair, `'<repo path>: <action> <Subject>'`, sorted. */
export function nameOnlyChecks(
  repoRoot: string,
  conditional: Readonly<Record<string, readonly string[]>>
): string[] {
  const found = new Set<string>()
  for (const file of instanceCheckFiles(repoRoot)) {
    const rel = path.relative(repoRoot, file).split(path.sep).join('/')
    for (const m of uncommented(readFileSync(file, 'utf8')).matchAll(NAME_ONLY_CHECK)) {
      const [, , action, subject] = m as unknown as [string, string, string, string]
      if (conditional[subject]?.includes(action)) found.add(`${rel}: ${action} ${subject}`)
    }
  }
  return [...found].sort()
}

/**
 * A gate list keyed by repo path: each entry's file resolved (`fileOf`), the entries whose file
 * does not exist in `repoRoot` left out (a scaffold file the app removed).
 */
export function gatesByPath(
  gates: Readonly<Record<string, string>>,
  repoRoot: string
): Map<string, string> {
  const out = new Map<string, string>()
  for (const entry of Object.keys(gates)) {
    const at = entry.lastIndexOf(': ')
    if (at < 0) continue
    let file: string
    try {
      file = fileOf(entry.slice(0, at), { repoRoot })
    } catch {
      continue
    }
    if (!existsSync(path.join(repoRoot, file))) continue
    out.set(`${file}${entry.slice(at)}`, entry)
  }
  return out
}
