/**
 * The agent services take the app's agents as an `AgentDirectory` argument and never import the
 * app's list (`services/agents/registry.ts`). Two halves:
 *
 * - a directory built BY HAND over two definitions drives the services, so the kit's agent code
 *   needs no app registry to answer;
 * - the agents unit carries the app's directory, and `agentDirectoryOf(units)` reads it back —
 *   or throws `AgentDirectoryMissingError` for a list with no agents unit;
 * - a source scan: no file under `services/agents/` but `registry.ts` (and the app-owned
 *   `examples/`), none under `workflows/`, and none under `plugins/api/` but the shell barrel
 *   (`index.ts`, for the zero-context plugin API members) imports the registry — statically, by
 *   type or at call time.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { ERROR_CODES } from '@rocketflare/shared/errors'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { assertAutonomyTarget } from '@/api/services/agents/autonomy-limits'
import {
  type AnyAgentEntry,
  agentDefinitions,
  agentOf,
  createAgentDirectory,
  isInstalledAgent,
} from '@/api/services/agents/definition'
import {
  AgentDirectoryMissingError,
  agentDirectoryOf,
  createKitAgentsUnit,
} from '@/api/services/agents/kit-unit'
import { agentDirectory } from '@/api/services/agents/registry'
import { agentTriggerSubscribers, bindableAgents } from '@/api/services/agents/triggers'
import { approversFor } from '@/api/services/agents/visibility'
import { assertBudgetTarget } from '@/api/services/budgets'
import { KIT_UNIT_IDS } from '@/api/units'
import { testHost } from '../helpers/entry-points'

const SUBMITTED = 'handmade.form.submitted'

const entry = (key: string, extra: Partial<AnyAgentEntry> = {}): AnyAgentEntry =>
  ({
    meta: {
      key,
      title: `Title of ${key}`,
      description: `About ${key}`,
      promptKey: key,
      exclusive: false,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    },
    ...extra,
  }) as unknown as AnyAgentEntry

const agents = createAgentDirectory(
  {
    'handmade.picker': entry('handmade.picker', {
      bindable: [{ event: SUBMITTED, input: () => ({}) }] as unknown as AnyAgentEntry['bindable'],
    }),
    'handmade.auto': entry('handmade.auto', {
      meta: { ...entry('handmade.auto').meta, approvers: 'admin' },
      triggers: [{ event: SUBMITTED, input: () => ({}) }] as unknown as AnyAgentEntry['triggers'],
    }),
  },
  key => (key === 'handmade.auto' ? 'handmade' : 'core')
)

describe('a hand-built AgentDirectory', () => {
  it('answers its own agents and nothing else, toString included', () => {
    expect(agents.keys()).toEqual(['handmade.picker', 'handmade.auto'])
    expect(agentDefinitions(agents).map(a => a.meta.key)).toEqual(agents.keys())
    expect(isInstalledAgent(agents, 'handmade.auto')).toBe(true)
    expect(isInstalledAgent(agents, 'other.not-installed')).toBe(false)
    expect(agents.get('toString')).toBeUndefined()
    expect(agents.unitOf('handmade.auto')).toBe('handmade')
    expect(agents.unitOf('handmade.picker')).toBe('core')
    expect(() => agentOf(agents, 'nope')).toThrow('Unknown agent: nope')
  })

  it('drives the event services: the picker list and one subscriber per trigger', () => {
    expect(bindableAgents(SUBMITTED, agents)).toEqual([
      {
        key: 'handmade.picker',
        title: 'Title of handmade.picker',
        description: 'About handmade.picker',
      },
    ])
    expect(bindableAgents('handmade.other', agents)).toEqual([])
    expect(agentTriggerSubscribers(agents).map(s => [s.id, s.event])).toEqual([
      ['trigger:handmade.auto:0', SUBMITTED],
    ])
  })

  it('drives the approver rule and the admin targets', () => {
    expect(approversFor(agents, 'handmade.auto')).toBe('admin')
    expect(approversFor(agents, 'handmade.picker')).toBe('requester')
    expect(approversFor(agents, 'other.not-installed')).toBe('requester')
    expect(() =>
      assertAutonomyTarget(agents, testHost.units, 'agent', 'handmade.auto')
    ).not.toThrow()
    expect(() =>
      assertAutonomyTarget(agents, testHost.units, 'agent', 'other.not-installed')
    ).toThrow(
      expect.objectContaining({ statusCode: 404, code: ERROR_CODES.autonomyTargetNotFound })
    )
    expect(() =>
      assertBudgetTarget(agents, testHost.units, 'agent', 'handmade.picker')
    ).not.toThrow()
    expect(() =>
      assertBudgetTarget(agents, testHost.units, 'agent', 'other.not-installed')
    ).toThrow(expect.objectContaining({ statusCode: 404, code: 'budget_target_not_found' }))
  })
})

describe('agentDirectoryOf', () => {
  it('reads back the directory the agents unit was built over, wherever it sits in the list', () => {
    const unit = createKitAgentsUnit(agents as never)
    expect(agentDirectoryOf([unit])).toBe(agents)
    const other = { id: 'other', kind: 'domain' } as const
    expect(agentDirectoryOf([other, unit, other])).toBe(agents)
  })

  it('reads the app’s directory off the app’s units', () => {
    expect(agentDirectoryOf(testHost.units)).toBe(agentDirectory)
  })

  it('throws a named error for a list with no agents unit — never an empty directory', () => {
    const cases = [
      [],
      [{ id: 'fixture', kind: 'plugin' } as const],
      // The agents unit's id without the directory: a hand-built stand-in carries no agents.
      [{ id: KIT_UNIT_IDS.agents, kind: 'kit' } as const],
    ]
    for (const units of cases) {
      expect(() => agentDirectoryOf(units)).toThrow(AgentDirectoryMissingError)
      expect(() => agentDirectoryOf(units)).toThrow(/No agents unit \(kit:agents\)/)
    }
  })
})

// ---- the source guard ----------------------------------------------------------------------------

const SRC = path.resolve(__dirname, '../../src')
const AGENTS_DIR = path.join(SRC, 'api/services/agents')
const REGISTRY = path.join(AGENTS_DIR, 'registry.ts')

/** Each allowed importer of the registry, with why. Nothing else under the two trees may. */
const ALLOWED = new Map([
  [path.join(SRC, 'plugins/api/index.ts'), 'the shell barrel: the zero-context plugin API members'],
])

/** Every module specifier in a file: static, type-only, re-export and `import()`. */
const SPECIFIERS = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return filesUnder(full)
    return /\.tsx?$/.test(name) ? [full] : []
  })
}

function importsRegistry(file: string): boolean {
  for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIERS)) {
    const spec = match[1] ?? ''
    const resolved = spec.startsWith('@/')
      ? path.join(SRC, spec.slice(2))
      : spec.startsWith('.')
        ? path.resolve(path.dirname(file), spec)
        : null
    if (resolved && resolved.replace(/\.ts$/, '') === REGISTRY.replace(/\.ts$/, '')) return true
  }
  return false
}

describe('the agent registry stays the app’s', () => {
  const scanned = [
    ...filesUnder(AGENTS_DIR).filter(
      f => f !== REGISTRY && !f.startsWith(path.join(AGENTS_DIR, 'examples') + path.sep)
    ),
    ...filesUnder(path.join(SRC, 'plugins/api')),
    ...filesUnder(path.join(SRC, 'api/workflows')),
  ]

  it('scans the files it means to', () => {
    expect(scanned).toContain(path.join(AGENTS_DIR, 'runs.ts'))
    expect(scanned).toContain(path.join(SRC, 'plugins/api/agent-runs.ts'))
    expect(scanned).toContain(path.join(SRC, 'api/workflows/agent-run-body.ts'))
    expect(importsRegistry(path.join(SRC, 'plugins/api/index.ts'))).toBe(true)
  })

  it('is imported by no agent service, no Workflow module and no plugin API module but the barrel', () => {
    const offenders = scanned
      .filter(f => !ALLOWED.has(f) && importsRegistry(f))
      .map(f => path.relative(SRC, f))
    expect(offenders).toEqual([])
  })
})
