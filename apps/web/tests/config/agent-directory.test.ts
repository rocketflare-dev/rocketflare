/**
 * The agent services take the app's agents as an `AgentDirectory` argument and never import the
 * app's list (`services/agents/registry.ts`). Two halves:
 *
 * - the agents unit carries the app's directory, and `agentDirectoryOf(units)` reads it back (a
 *   directory built by hand driving the services, and the error for a list with no agents unit,
 *   are kit-agents' test: `packages/kit-agents/tests/config/agent-directory.test.ts`);
 * - a source scan: no file under `services/agents/` but `registry.ts` (and the app-owned
 *   `examples/`), none under `workflows/`, and none under `plugins/api/` imports the registry —
 *   statically, by type or at call time. The barrel's zero-context members read the app's unit
 *   list (`units/app-units`), as every other context does.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { agentDirectoryOf } from '@rocketflare/kit-agents/unit'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { importTarget, kitFile, kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'

describe('the app’s agents unit', () => {
  it('reads the app’s directory off the app’s units', () => {
    expect(agentDirectoryOf(testHost.units)).toBe(agentDirectory)
  })
})

// ---- the source guard ----------------------------------------------------------------------------

const REPO = path.resolve(__dirname, '../../../..')
const SRC = path.resolve(__dirname, '../../src')
/** The app's registry and the plugin API barrel: shell files, which stay where they are. */
const REGISTRY = path.join(SRC, 'api/services/agents/registry.ts')
const BARREL = path.join(SRC, 'plugins/api/index.ts')

/** Each allowed importer of the registry, with why. Nothing else under the trees scanned may. */
const ALLOWED = new Map<string, string>()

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
    // The scan sees an import of it where there is one: the app's composition imports it.
    expect(importsRegistry(path.join(SRC, 'kit.ts'))).toBe(true)
  })

  it('is imported by no agent service, no Workflow module and no plugin API module', () => {
    const offenders = scanned
      .filter(f => !ALLOWED.has(f) && importsRegistry(f))
      .map(f => path.relative(REPO, f))
    expect(offenders).toEqual([])
  })
})
