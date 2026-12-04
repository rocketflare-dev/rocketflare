/**
 * `release-check.mjs --deployable` (deploy.yml's guard) warns, and never fails, when a deploy
 * toml has no live `[ai]` binding: the state an older `pnpm bootstrap --offline` committed, which
 * a copy then deployed without Workers AI ever after.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toggleAiBlock } from '../../../../packages/kit-tools/src/setup/bootstrap-lib.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const SCRIPT = path.join(REPO, 'packages/kit-tools/bin/release-check.mjs')
const TOMLS = ['wrangler.toml', 'wrangler.staging.toml']
const shipped = (file: string) =>
  readFileSync(path.join(REPO, 'apps/web/tests/kit-only/fixtures', file), 'utf8')

let root: string
const writeToml = (file: string, text: string) =>
  writeFileSync(path.join(root, 'apps/web', file), text)
const deployable = () =>
  spawnSync(process.execPath, [SCRIPT, '--deployable', '--repo-root', root], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '' },
  })

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'release-ai-'))
  mkdirSync(path.join(root, 'apps/web'), { recursive: true })
  for (const file of TOMLS) writeToml(file, shipped(file))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('release-check --deployable and the [ai] binding', () => {
  it('says nothing when both tomls bind [ai]', () => {
    const r = deployable()
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).not.toContain('::warning::')
  })

  it('warns, naming the toml, when bootstrap --offline commented [ai] out', () => {
    writeToml('wrangler.toml', toggleAiBlock(shipped('wrangler.toml'), 'off'))
    const r = deployable()
    expect(r.status, r.stderr).toBe(0)
    const warnings = r.stdout.split('\n').filter(l => l.startsWith('::warning::'))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(
      /^::warning::apps\/web\/wrangler\.toml: the \[ai\] block is commented out/
    )
    expect(warnings[0]).toContain('pnpm bootstrap --online')
  })

  it('warns when a toml has no [ai] block at all', () => {
    const text = shipped('wrangler.staging.toml')
    writeToml('wrangler.staging.toml', text.replace(/^\[ai\]\nbinding = "AI"\n/m, ''))
    const r = deployable()
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('::warning::apps/web/wrangler.staging.toml: no [ai] binding')
  })
})
