// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's examples phase over a 0.x copy that kept the kit's example agents: the release
 * ships them as one `example-agents` domain for copying (`copyFrom`), which `replaces` the three
 * `example-agent-*` surfaces the copy recorded, so a copy holding any of their anchors has the
 * domain added and one holding none gets nothing. Over a real git tree, no kit.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { examplesToRemove } from '../../../../scripts/replant/check.mjs'

const ANCHOR = 'apps/web/src/api/services/agents/examples/research-topic.ts'
const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

/** A copy whose `main` holds `files`; its recorded surfaces are the 0.x agents'. */
function copyWith(files: string[]) {
  const root = mkdtempSync(path.join(tmpdir(), 'replant-examples-'))
  roots.push(root)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  for (const f of ['README.md', ...files]) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true })
    writeFileSync(path.join(root, f), 'x\n')
  }
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'main')
  const surfaces = ['summarize-text', 'research-topic', 'triage-research'].map(key => ({
    id: `example-agent-${key}`,
    kind: 'example',
    anchor: `apps/web/src/api/services/agents/examples/${key}.ts`,
  }))
  return { root, provenance: { data: { surfaces } } }
}

const release = {
  surfaces: [
    {
      id: 'example-agents',
      kind: 'example',
      anchor: 'apps/web/src/example-agents/index.ts',
      copyFrom: 'packages/kit-examples/src/example-agents',
      replaces: ['example-agent-summarize-text', 'example-agent-research-topic'],
    },
  ],
}

describe('the examples phase and a surface that replaces others', () => {
  it('adds the domain for a copy that kept one of the agents it replaces', () => {
    expect(examplesToRemove(release, copyWith([ANCHOR]), 'main')).toEqual({
      remove: [],
      keep: [],
      add: ['example-agents'],
    })
  })

  it('adds nothing for a copy that removed them', () => {
    expect(examplesToRemove(release, copyWith([]), 'main').add).toEqual([])
  })
})
