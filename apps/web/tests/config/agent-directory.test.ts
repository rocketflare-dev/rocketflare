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
import { assertBudgetTarget } from '@rocketflare/kit-agents/budgets/budgets'
import {
  type AnyAgentEntry,
  agentDefinitions,
  agentOf,
  createAgentDirectory,
  isInstalledAgent,
} from '@rocketflare/kit-agents/definition'
import { assertAutonomyTarget } from '@rocketflare/kit-agents/governance/autonomy-limits'
import { agentTriggerSubscribers, bindableAgents } from '@rocketflare/kit-agents/runs/triggers'
import {
  AgentDirectoryMissingError,
  agentDirectoryOf,
  createKitAgentsUnit,
} from '@rocketflare/kit-agents/unit'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { importTarget, kitFile, kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { agentDirectory } from '@/api/services/agents/registry'
import { approversFor } from '../../../../packages/kit-agents/src/runs/visibility'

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

const REPO = path.resolve(__dirname, '../../../..')
const SRC = path.resolve(__dirname, '../../src')
/** The app's registry and the plugin API barrel: shell files, which stay where they are. */
const REGISTRY = path.join(SRC, 'api/services/agents/registry.ts')
const BARREL = path.join(SRC, 'plugins/api/index.ts')

/** Each allowed importer of the registry, with why. Nothing else under the trees scanned may. */
const ALLOWED = new Map([[BARREL, 'the shell barrel: the zero-context plugin API members']])

/** Absolute paths of a kit folder's files (`packages/kit-tools/src/repository/kit-files.mjs`), in place or moved. */
const kitTree = (key: string | string[]) =>
  kitFiles(key, { match: /\.tsx?$/ }).map(f => path.join(REPO, f))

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
    const target = importTarget(path.relative(REPO, file).split(path.sep).join('/'), spec)
    if (target && path.join(REPO, target) === REGISTRY) return true
  }
  return false
}

describe('the agent registry stays the app’s', () => {
  // All of kit-agents (its agent services and the Workflow body among them), the Workflow class,
  // kit-sdk (the plugin API modules), and the shell's own plugin API files beside the barrel.
  const examples = path.join(SRC, 'api/services/agents/examples') + path.sep
  const scanned = [
    ...new Set([
      ...kitTree('kit-agents'),
      path.join(REPO, kitFile('kit-platform-cloudflare/agent-run')),
      ...kitTree('kit-sdk'),
      ...filesUnder(path.dirname(BARREL)),
    ]),
  ].filter(f => f !== REGISTRY && !f.startsWith(examples))

  it('scans the files it means to', () => {
    expect(scanned).toContain(path.join(REPO, kitFile('kit-agents/runs/internal/runs')))
    expect(scanned).toContain(path.join(REPO, kitFile('kit-sdk/agent-runs')))
    expect(scanned).toContain(
      path.join(REPO, kitFile('kit-agents/runtime/internal/agent-run-body'))
    )
    expect(scanned).toContain(BARREL)
    expect(importsRegistry(BARREL)).toBe(true)
  })

  it('is imported by no agent service, no Workflow module and no plugin API module but the barrel', () => {
    const offenders = scanned
      .filter(f => !ALLOWED.has(f) && importsRegistry(f))
      .map(f => path.relative(REPO, f))
    expect(offenders).toEqual([])
  })
})
