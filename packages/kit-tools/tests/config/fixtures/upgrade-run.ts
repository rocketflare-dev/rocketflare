/**
 * Running the upgrader in a test: in-process, no hand-over, the identity formatter unless a test
 * passes Biome's, and a command runner that records what it was asked to run and runs nothing.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import path from 'node:path'
import type { comparePluginWithKit } from '../../../src/upgrade/plugin-compat.mjs'
import { identityFormatter } from '../../../src/upgrade/upgrade-plan.mjs'
import { runUpgrade } from '../../../src/upgrade/upgrade-run.mjs'
import type { Copy } from './upgrade-kit'

export interface Ran {
  exitCode: number
  plan?: any
  report?: { md: string; json: string }
  out: string
  commands: string[]
}

export function upgrade(
  copy: Copy,
  argv: string[],
  options: {
    fail?: string
    format?: (files: Map<string, string>, label: string) => Map<string, string>
    afterWrite?: (index: number, rel: string) => void
    comparePlugin?: typeof comparePluginWithKit
  } = {}
): Ran {
  const lines: string[] = []
  const commands: string[] = []
  const r = runUpgrade({
    root: copy.root,
    argv,
    self: { version: null, toolsDir: '' },
    handover: false,
    format: options.format ?? identityFormatter,
    today: '2026-12-04',
    log: l => lines.push(l),
    warn: l => lines.push(l),
    afterWrite: options.afterWrite,
    comparePlugin: options.comparePlugin,
    run: (cmd, args) => {
      const line = [cmd, ...args].join(' ')
      commands.push(line)
      return { status: options.fail && line.includes(options.fail) ? 1 : 0 }
    },
  })
  return { ...r, out: lines.join('\n'), commands }
}

/** Every file under `root` but `.git` and `.upgrade`, with its bytes and mode: a tree's fingerprint. */
export function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string, rel: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (rel === '' && (e.name === '.git' || e.name === '.upgrade')) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      const abs = path.join(dir, e.name)
      if (e.isDirectory()) walk(abs, r)
      else if (e.isSymbolicLink()) out[r] = `link:${readlinkSync(abs)}`
      else out[r] = `${statSync(abs).mode.toString(8)}:${readFileSync(abs).toString('base64')}`
    }
  }
  walk(root, '')
  return out
}

/** `git status --porcelain` of the copy, untracked files listed one by one. */
export function gitStatus(root: string): string {
  return execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: root,
    encoding: 'utf8',
  }).trim()
}
