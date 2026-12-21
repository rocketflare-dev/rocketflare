/**
 * An example surface (`kind: "example"` in `.rocketflare.json`) is removable: an app deletes its
 * `paths` and its registry lines, and the gate stays green with no other test edit. That holds
 * only while no test OUTSIDE the surface leans on the example — names its agent key, or imports
 * one of its files. Core tests use the fixture agents instead (`packages/kit-testkit/src/fixtures/fixture-agents.ts`).
 *
 * Two checks per example surface, over every test file in the checkout (tracked or new):
 *
 * - **key**: a surface anchored on an example agent (`…/agents/examples/<key>.ts`) owns `<key>`; a
 *   test naming it as a token must be in the surface's `paths`. A surface that `requires` another
 *   (`triage-research` runs `research-topic`'s body) goes with it, so its paths count too.
 * - **import**: a test importing one of the surface's own files must be in its `paths` — this is
 *   the check for the surfaces with no key (`example-cli-commands`).
 * - an example APP DOMAIN (anchored on `apps/web/src/<id>/index.ts`) owns `<id>` as its key — its
 *   flag, its mount, its unit id — and every file under its globs (`apps/web/src/<id>/**`, its
 *   shared and CLI trees): a test reaching it by name or by import (`@/<id>/…`,
 *   `@rocketflare/shared/<id>/…`, a dynamic `import()` too) fails in a copy that deletes it.
 *
 * Kit-only because it judges THIS checkout's manifest; `tests/kit-only/**` itself is not scanned.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readTreeManifest } from '../../../../packages/kit-tools/src/repository/internal/kit-lists.mjs'

interface Surface {
  id: string
  kind: string
  anchor: string
  paths: string[]
  requires?: { surfaces?: string[] }
  remove?: { keep?: string }
}

const REPO_ROOT = path.resolve(__dirname, '../../../..')
// The kit's surfaces (`packages/kit-tools/kit.json`) with the installed plugins'.
const surfaces = (readTreeManifest(REPO_ROOT) as unknown as { surfaces: Surface[] }).surfaces
// A kept example (`remove.keep`: the demo seed, the threat model) is never removed, so no test can
// be stranded by its removal.
const examples = surfaces.filter(s => s.kind === 'example' && !s.remove?.keep)

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(f => existsSync(path.join(REPO_ROOT, f)))

/**
 * Where a test lives: every app's `tests/`, a plugin's `tests/`, the whole eval app, and a
 * workspace package's tests (`packages/kit-*`, `packages/plugin-*`: `tests/` or any `tests/` in
 * its `src/`).
 */
const IN_SCOPE = [
  /^apps\/[^/]+\/tests\//,
  /^apps\/web\/src\/plugins\/[^/]+\/tests\//,
  /^apps\/evals\//,
  /^packages\/(?:kit|plugin)-[^/]+\/(?:.+\/)?tests\//,
]
/**
 * kit-examples' own tests run over the test kit's fixture app, which wires the package: removing
 * an example from an app never touches them.
 */
const NOT_SCANNED = /^packages\/kit-examples\//
const isScanned = (f: string) =>
  IN_SCOPE.some(re => re.test(f)) &&
  !NOT_SCANNED.test(f) &&
  !f.split('/').includes('kit-only') &&
  /\.(ts|tsx|mts|mjs|js|json|jsonl|md)$/.test(f)
const scanned = files.filter(isScanned)

const EXAMPLE_AGENT_ANCHOR = /^apps\/web\/src\/api\/services\/agents\/examples\/([a-z0-9-]+)\.ts$/
/** An app domain's anchor: its server half's `index.ts`, directly under `apps/web/src/`. */
const EXAMPLE_DOMAIN_ANCHOR = /^apps\/web\/src\/([a-z0-9-]+)\/index\.ts$/

/** The key a surface owns (an example agent's key, an example domain's id), or null. */
function exampleKey(surface: Pick<Surface, 'anchor'>): string | null {
  return (
    EXAMPLE_AGENT_ANCHOR.exec(surface.anchor)?.[1] ??
    EXAMPLE_DOMAIN_ANCHOR.exec(surface.anchor)?.[1] ??
    null
  )
}

/** `key` as a whole token — `'summarize-text'`, `examples/summarize-text.ts` — not inside a longer id. */
function namesKey(text: string, key: string): boolean {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`).test(text)
}

const EXT = /\.(ts|tsx|mts|mjs|js)$/

/** Repo paths (extension dropped) a file's static and dynamic imports resolve to. */
function importedPaths(file: string, text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|^import\s+)['"]([^'"]+)['"]/gm)) {
    const spec = m[1] ?? ''
    let target: string | null = null
    if (spec.startsWith('@/')) target = path.posix.join('apps/web/src', spec.slice(2))
    else if (spec.startsWith('@rocketflare/shared/'))
      target = path.posix.join('packages/shared/src', spec.slice('@rocketflare/shared/'.length))
    else if (spec.startsWith('.')) target = path.posix.join(path.posix.dirname(file), spec)
    if (target) out.push(target.replace(EXT, '').replace(/\/index$/, ''))
  }
  return out
}

/** A surface's own source files, as import targets (non-code paths left out; globs kept). */
function importTargets(surface: Surface): string[] {
  return surface.paths
    .filter(p => p.includes('*') || EXT.test(p))
    .map(p => (p.includes('*') ? p : p.replace(EXT, '').replace(/\/index$/, '')))
}

/** Does an import (extension dropped) land on one of the targets — a file, or under a glob? */
function hitsTarget(imported: string, targets: readonly string[]): boolean {
  return targets.some(t =>
    t.includes('*')
      ? path.posix.matchesGlob(imported, t) ||
        ['.ts', '.tsx', '/index.ts'].some(ext => path.posix.matchesGlob(imported + ext, t))
      : t === imported
  )
}

/** Is a file among the paths (exact, or under one of their globs)? */
function ownedBy(paths: ReadonlySet<string>, file: string): boolean {
  if (paths.has(file)) return true
  for (const p of paths) if (p.includes('*') && path.posix.matchesGlob(file, p)) return true
  return false
}

/**
 * Tests that name an example DOMAIN's id only as opaque data — a mocked session's `domains`, a
 * fixture unit's `dependsOn`, an entity type in an eval dataset, a pinned path — and pass in a
 * copy that deleted the domain (proved by the copy-without-examples gate). Anything that LOOKS
 * the domain up in the running app (its flag, its mount, its grants) is not data and fails here.
 * Shrink this list; never grow it to make a red check green.
 */
const NAMES_AS_DATA: Record<string, readonly string[]> = {
  'example-agents': [
    // The frozen 1.0.0 manifest example names the file `packages/shared/src/ai/example-agents.ts`.
    'packages/kit-tools/tests/config/fixtures/golden/rocketflare.json',
  ],
  'example-hr': [
    'packages/kit-cli/tests/cli/commands.test.ts',
    'packages/kit-core/tests/api/job-actor.test.ts',
    'packages/kit-core/tests/config/role-matrix.test.ts',
    'packages/kit-core/tests/config/units-grants.test.ts',
    'apps/web/tests/kit-only/ui/domain-access.test.tsx',
    'apps/web/tests/kit-only/ui/domain-flows.test.tsx',
    'packages/kit-ui/tests/ui/domain-guard.test.tsx',
    'packages/kit-ui/tests/ui/route-pins-areas.test.tsx',
    // A fixture checkout's files, written to a temporary directory: the name is the fixture's.
    'packages/kit-tools/tests/config/units-lib.test.ts',
  ],
  'example-sales': [
    'packages/kit-evals/src/facts.ts',
    'packages/kit-evals/tests/evals/facts.test.ts',
    'packages/kit-evals/tests/evals/scoring.test.ts',
    'packages/kit-agents/tests/api/agent-directory-paths.test.ts',
    'packages/kit-agents/tests/api/agent-run-subject.test.ts',
    'apps/web/tests/example-hr/ui/leave-nav.test.tsx',
    'apps/web/tests/kit-only/ui/domain-access.test.tsx',
    'apps/web/tests/kit-only/ui/domain-flows.test.tsx',
    'packages/kit-ui/tests/ui/domain-guard.test.tsx',
  ],
}

/** Paths that leave with `surface`: its own, and those of every surface requiring it. */
function leavesWith(surface: Surface): Set<string> {
  const dependents = surfaces.filter(s => s.requires?.surfaces?.includes(surface.id))
  return new Set([surface, ...dependents].flatMap(s => s.paths))
}

describe('the helpers', () => {
  it('derive a key from an example agent anchor only', () => {
    expect(exampleKey({ anchor: 'apps/web/src/api/services/agents/examples/my-agent.ts' })).toBe(
      'my-agent'
    )
    expect(exampleKey({ anchor: 'apps/cli/src/commands/members.ts' })).toBeNull()
  })

  it('derive an example domain’s id from its anchor, and match imports under its globs', () => {
    expect(exampleKey({ anchor: 'apps/web/src/my-domain/index.ts' })).toBe('my-domain')
    expect(exampleKey({ anchor: 'apps/web/src/my-domain/server/routes.ts' })).toBeNull()
    const targets = ['apps/web/src/my-domain/**', 'packages/shared/src/my-domain/**']
    expect(hitsTarget('apps/web/src/my-domain/ui', targets)).toBe(true)
    expect(hitsTarget('packages/shared/src/my-domain/index', targets)).toBe(true)
    expect(hitsTarget('apps/web/src/my-domainx/ui', targets)).toBe(false)
    expect(
      ownedBy(new Set(['apps/web/tests/my-domain/**']), 'apps/web/tests/my-domain/a.test.ts')
    ).toBe(true)
  })

  it('match a key as a token, never inside a longer id', () => {
    expect(namesKey("agentKey: 'my-agent'", 'my-agent')).toBe(true)
    expect(namesKey('invoke_agent my-agent', 'my-agent')).toBe(true)
    expect(namesKey("import x from './examples/my-agent'", 'my-agent')).toBe(true)
    expect(namesKey("'example-agent-my-agent'", 'my-agent')).toBe(false)
    expect(namesKey("'my-agent-b'", 'my-agent')).toBe(false)
  })

  it('resolve relative and @/ imports to repo paths', () => {
    const text = [
      "import { a } from '../src/commands/members'",
      "import b from '@/ui/pages/agents/forms/index'",
      "const c = await import('./sibling.ts')",
      "import 'zod'",
      "import { d } from '@rocketflare/shared/my-domain/index'",
    ].join('\n')
    expect(importedPaths('apps/cli/tests/x.test.ts', text)).toEqual([
      'apps/cli/src/commands/members',
      'apps/web/src/ui/pages/agents/forms',
      'apps/cli/tests/sibling',
      'packages/shared/src/my-domain',
    ])
  })

  it('scan a workspace package’s tests, and not its source', () => {
    expect(isScanned('packages/kit-agents/tests/runs.test.ts')).toBe(true)
    expect(isScanned('packages/kit-agents/src/runs/tests/runs.test.ts')).toBe(true)
    expect(isScanned('packages/plugin-orders/tests/api/orders.test.ts')).toBe(true)
    expect(isScanned('packages/kit-agents/src/runs/start.ts')).toBe(false)
    expect(isScanned('packages/shared/tests/x.test.ts')).toBe(false)
  })
})

describe.each(examples.map(s => [s.id, s] as const))('example surface %s', (_id, surface) => {
  const key = exampleKey(surface)
  const owned = leavesWith(surface)

  it.skipIf(key === null)("lists every test that names the example's key", () => {
    const offenders = scanned.filter(
      f =>
        !ownedBy(owned, f) &&
        !(NAMES_AS_DATA[surface.id] ?? []).includes(f) &&
        namesKey(readFileSync(path.join(REPO_ROOT, f), 'utf8'), key as string)
    )
    expect(
      offenders,
      `these name '${key}' but are not in ${surface.id}'s paths — use the fixture unit ` +
        '(packages/kit-testkit/src/fixtures/fixture-agents.ts), or add the file to the surface'
    ).toEqual([])
  })

  it("lists every test that imports one of the example's files", () => {
    const targets = importTargets(surface)
    const offenders = scanned.filter(
      f =>
        !ownedBy(owned, f) &&
        EXT.test(f) &&
        importedPaths(f, readFileSync(path.join(REPO_ROOT, f), 'utf8')).some(p =>
          hitsTarget(p, targets)
        )
    )
    expect(offenders, `these import ${surface.id}'s files but are not in its paths`).toEqual([])
  })
})
