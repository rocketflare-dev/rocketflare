/**
 * The build map's hook (`bin/map-hook.mjs`) end to end, as Claude Code drives it: JSON on stdin,
 * exit code and output back, run from a copy of this package inside a throwaway git repository
 * (the hook finds the checkout from its own path). The decisions are `src/map/map-hooks.mjs`.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { takesOwnership } from '../../src/map/map-hooks.mjs'
import { addRule, startBuild, stopBuild } from '../../src/map/map-lib.mjs'
import { buildOpen, readState, STATE_FILE, writeState } from '../../src/map/map-state.mjs'

const PACKAGE_ROOT = path.resolve(__dirname, '../..')
let root: string

function hook(payload: Record<string, unknown>) {
  const r = spawnSync(process.execPath, [path.join(root, 'packages/kit-tools/bin/map-hook.mjs')], {
    input: JSON.stringify({ cwd: root, ...payload }),
    encoding: 'utf8',
  })
  return { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr.trim() }
}
const stop = (session: string) =>
  hook({ hook_event_name: 'Stop', session_id: session, stop_hook_active: false })
const bash = (session: string, command: string) =>
  hook({
    hook_event_name: 'PostToolUse',
    session_id: session,
    tool_name: 'Bash',
    tool_input: { command },
  })

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'map-hook-'))
  cpSync(PACKAGE_ROOT, path.join(root, 'packages/kit-tools'), {
    recursive: true,
    filter: src => !src.includes(`${path.sep}node_modules`),
  })
  symlinkSync(
    path.join(PACKAGE_ROOT, 'node_modules'),
    path.join(root, 'packages/kit-tools/node_modules')
  )
  execFileSync('git', ['init', '-q'], { cwd: root })
  writeFileSync(path.join(root, '.gitignore'), '.rocketflare/\n.test-results/\n')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
beforeEach(() => {
  if (buildOpen(root)) stopBuild(root, 'next test')
})

describe('with no open build', () => {
  it('every event exits 0 with nothing to say', () => {
    for (const event of ['SessionStart', 'Stop', 'PostToolUse']) {
      expect(hook({ hook_event_name: event, session_id: 's1' })).toEqual({
        status: 0,
        stdout: '',
        stderr: '',
      })
    }
  })
})

describe('with an open build', () => {
  it('SessionStart prints one line: destination, phase, how to resume and close', () => {
    startBuild(root, { destination: 'Equipment booking' })
    const { status, stdout } = hook({ hook_event_name: 'SessionStart', session_id: 's1' })
    expect(status).toBe(0)
    expect(stdout.split('\n')).toHaveLength(1)
    expect(stdout).toContain('"Equipment booking"')
    expect(stdout).toContain('phase chart')
    expect(stdout).toContain('pnpm map next')
    expect(stdout).toContain('pnpm map stop')
  })

  it('PostToolUse records the session that ran pnpm map start or next as the owner', () => {
    startBuild(root, { destination: 'Equipment booking' })
    bash('s1', 'pnpm map rule "x"')
    expect(readState(root)?.owner).toBeNull()
    bash('s1', 'pnpm map start "Equipment booking"')
    expect(readState(root)?.owner).toBe('s1')
    bash('s2', 'cd /x && pnpm --silent map next')
    expect(readState(root)?.owner).toBe('s2')
    hook({
      hook_event_name: 'PostToolUse',
      session_id: 's3',
      tool_name: 'Read',
      tool_input: { command: 'pnpm map next' },
    })
    expect(readState(root)?.owner).toBe('s2')
  })

  it('Stop: another session is let go silently', () => {
    startBuild(root, { destination: 'Equipment booking', unattended: true })
    bash('owner', 'pnpm map next')
    expect(stop('someone-else')).toEqual({ status: 0, stdout: '', stderr: '' })
  })

  it('Stop, interactive: never blocks, and shows the owner a one-line status', () => {
    startBuild(root, { destination: 'Equipment booking' })
    addRule(root, 'one')
    bash('owner', 'pnpm map next')
    const { status, stdout, stderr } = stop('owner')
    expect(status).toBe(0)
    expect(stderr).toBe('')
    const message = JSON.parse(stdout).systemMessage as string
    expect(message.split('\n')).toHaveLength(1)
    expect(message).toContain('phase chart')
  })

  it('Stop, unattended: holds the turn with the unmet criteria, and lets go once none remain', () => {
    startBuild(root, { destination: 'Equipment booking', unattended: true })
    bash('owner', 'pnpm map next')
    const held = stop('owner')
    expect(held.status).toBe(2)
    expect(held.stdout).toBe('')
    expect(held.stderr).toContain('chart: the map has no ticket yet')

    // With nothing unmet (a state the command would have archived), the turn ends.
    const state = readState(root)
    if (!state) throw new Error('no state')
    writeState(root, { ...state, phase: 'report', steps: { ...state.steps, report: 'now' } })
    expect(stop('owner')).toEqual({ status: 0, stdout: '', stderr: '' })
  })

  it('fails open on a payload it cannot read', () => {
    startBuild(root, { destination: 'Equipment booking' })
    const r = spawnSync(
      process.execPath,
      [path.join(root, 'packages/kit-tools/bin/map-hook.mjs')],
      {
        input: 'not json',
        encoding: 'utf8',
      }
    )
    expect(r.status).toBe(0)
  })
})

describe('takesOwnership', () => {
  it('matches pnpm map start and next, not other verbs or other commands', () => {
    expect(takesOwnership('pnpm map start "x" --unattended')).toBe(true)
    expect(takesOwnership('pnpm map next')).toBe(true)
    expect(takesOwnership('git status && pnpm run map next')).toBe(true)
    expect(takesOwnership('pnpm map done T3')).toBe(false)
    expect(takesOwnership('echo pnpm-map next')).toBe(false)
    expect(takesOwnership(undefined)).toBe(false)
  })
})

it('looks for the state where the command keeps it (its fast exit names the path)', () => {
  expect(STATE_FILE).toBe('.rocketflare/build/state.json')
})
