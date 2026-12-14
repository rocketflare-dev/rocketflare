/**
 * `packages/kit-tools/bin/bootstrap.mjs`'s helpers over this checkout's own files: its `.nvmrc`,
 * its real `.dev.vars.example`, the `[ai]` block of BOTH real tomls (round-trips byte-identically
 * and, once off, parses with no `ai` table so the parity test stays green), its `.rocketflare.json`
 * `defaultPlugins`, and `bootstrap.mjs` itself run over the checkout with every step skipped (no
 * side effects), as itself and as root.
 *
 * Kit-only: split from kit-tools' package test (`packages/kit-tools/tests/config/bootstrap-lib.test.ts`,
 * which keeps the helpers over inline input): this half reads the checkout.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { describe, expect, it } from 'vitest'
import { readManifest } from '../../../../../packages/kit-tools/src/repository/internal/manifest.mjs'
import {
  aiBlockState,
  BOOTSTRAP_SKIPPABLE_STEPS,
  fillDevVars,
  parseNvmrc,
  planDefaultPlugins,
  readDevVars,
  toggleAiBlock,
} from '../../../../../packages/kit-tools/src/setup/bootstrap-lib.mjs'

const WEB_DIR = path.resolve(__dirname, '../../../../../apps/web')
const readWeb = (file: string) => fs.readFileSync(path.join(WEB_DIR, file), 'utf8')

describe('parseNvmrc / versionAtLeast', () => {
  it("reads this checkout's .nvmrc", () => {
    expect(parseNvmrc(readWeb('../../.nvmrc'))).toBe(26)
  })
})

describe('fillDevVars', () => {
  const REQUIRED = ['OAUTH_ENCRYPTION_KEY']
  const HEX = /^[0-9a-f]{64}$/

  it('the real example, filled with a real generator, yields a 64-hex key', () => {
    const example = readWeb('.dev.vars.example')
    const { text, filled } = fillDevVars(
      example,
      null,
      () => randomBytes(32).toString('hex'),
      REQUIRED
    )
    expect(filled).toEqual(['OAUTH_ENCRYPTION_KEY'])
    expect(readDevVars(text).OAUTH_ENCRYPTION_KEY).toMatch(HEX)
  })
})

describe('toggleAiBlock / aiBlockState', () => {
  it.each(['wrangler.toml', 'wrangler.staging.toml'])(
    '%s: off drops the `ai` table for the parser and round-trips',
    file => {
      // The checkout may be in either state (`pnpm bootstrap --offline`); normalise to on first,
      // and require both tomls to agree so the parity test cannot be surprised.
      const onDisk = readWeb(file)
      expect(['on', 'off']).toContain(aiBlockState(onDisk))
      expect(aiBlockState(onDisk)).toBe(aiBlockState(readWeb('wrangler.toml')))
      const original = aiBlockState(onDisk) === 'on' ? onDisk : toggleAiBlock(onDisk, 'on')
      expect((TOML.parse(original) as Record<string, unknown>).ai).toBeDefined()

      const off = toggleAiBlock(original, 'off')
      const parsed = TOML.parse(off) as Record<string, unknown>
      expect(parsed.ai).toBeUndefined()
      // Everything else survives: same tables, same values.
      const { ai: _ai, ...rest } = TOML.parse(original) as Record<string, unknown>
      expect(parsed).toEqual(rest)
      expect(toggleAiBlock(off, 'on')).toBe(original)
    }
  )
})

describe('planDefaultPlugins', () => {
  it('matches what the kit ships in .rocketflare.json', () => {
    const { manifest } = readManifest(path.join(WEB_DIR, '../..'))
    expect(Array.isArray(manifest?.defaultPlugins)).toBe(true)
    expect(planDefaultPlugins(manifest?.defaultPlugins, []).problems).toEqual([])
  })
})

describe('bootstrap.mjs with steps skipped', () => {
  const BOOTSTRAP = path.resolve(WEB_DIR, '../../packages/kit-tools/bin/bootstrap.mjs')
  // The child allows root: a coding sandbox may run this suite as uid 0, and
  // the root refusal is not what these runs are about. The refusal has its own test below.
  const runBootstrap = (args: string[], env: Record<string, string>, nodeArgs: string[] = []) =>
    spawnSync(process.execPath, [...nodeArgs, BOOTSTRAP, ...args], {
      encoding: 'utf8',
      env: { ...process.env, DEV_VERBOSE: '', ROCKETFLARE_ALLOW_ROOT: '1', ...env },
      timeout: 30_000,
    })
  // Runs bootstrap.mjs as if uid 0, whoever runs the suite: `os.userInfo` reports uid 0.
  const AS_ROOT = [
    '--import',
    `data:text/javascript,${encodeURIComponent(
      "import os from 'node:os'; const real = os.userInfo; os.userInfo = o => ({ ...real(o), uid: 0 })"
    )}`,
  ]
  const ALL_SKIPPED = ['--no-install', '--no-dev', '--offline', '--yes']

  it('every step skipped is a no-op run: each line says skipped, nothing is spawned or written', () => {
    const tomls = ['wrangler.toml', 'wrangler.staging.toml'].map(readWeb)
    const result = runBootstrap(ALL_SKIPPED, {
      ROCKETFLARE_BOOTSTRAP_SKIP: BOOTSTRAP_SKIPPABLE_STEPS.join(','),
    })
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(result.stdout).toMatch(/1\/10 toolchain\s+skipped \(ROCKETFLARE_BOOTSTRAP_SKIP\)/)
    expect(result.stdout).toMatch(/2\/10 install\s+skipped \(--no-install\); .*wrangler present/)
    expect(result.stdout).toMatch(/8\/10 cloudflare\s+skipped \(ROCKETFLARE_BOOTSTRAP_SKIP\)/)
    // A skipped cloudflare step leaves both tomls alone even under --offline.
    expect(['wrangler.toml', 'wrangler.staging.toml'].map(readWeb)).toEqual(tomls)
  })

  it('as root it refuses before any step unless ROCKETFLARE_ALLOW_ROOT=1', () => {
    const skip = { ROCKETFLARE_BOOTSTRAP_SKIP: BOOTSTRAP_SKIPPABLE_STEPS.join(',') }
    const refused = runBootstrap(ALL_SKIPPED, { ...skip, ROCKETFLARE_ALLOW_ROOT: '' }, AS_ROOT)
    expect(refused.status).toBe(3)
    expect(refused.stderr).toMatch(/refusing to run as root .*ROCKETFLARE_ALLOW_ROOT=1/)
    expect(refused.stdout).not.toMatch(/1\/10/)

    const allowed = runBootstrap(ALL_SKIPPED, skip, AS_ROOT)
    expect(allowed.status, allowed.stdout + allowed.stderr).toBe(0)
    expect(allowed.stdout).toMatch(/8\/10 cloudflare\s+skipped/)
  })
})
