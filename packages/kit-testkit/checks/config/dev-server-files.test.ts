/**
 * What the dev server (`pnpm dev`, `apps/web/vite.config.ts`) will serve and where it listens, read
 * from the RESOLVED Vite config, so a merge with Vite's defaults cannot hide a gap.
 *
 * - `server.fs.deny`: a list in the config replaces Vite's own (and without one the Cloudflare
 *   plugin's list replaces it, dropping some), so the config writes Vite's defaults out and adds
 *   the local secrets files (`.dev.vars`, `.dev.vars.*`, `.provision.env`, `.provision.env.*`).
 *   Each is refused by Vite's own check, which `/@fs/` requests go through; an ordinary source
 *   file is still served.
 * - `server.host`: `127.0.0.1` unless `DEV_HOST` opts in (`packages/kit-tools/src/setup/dev-ports.mjs`).
 *
 * A kit check (the always tier): harm (a local secret served to the network), it fails in every app.
 */
import path from 'node:path'
import { isFileLoadingAllowed, type ResolvedConfig, resolveConfig } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')

let config: ResolvedConfig
let viteDefaults: string[]

beforeAll(async () => {
  const saved = process.env.DEV_HOST
  delete process.env.DEV_HOST
  try {
    config = await resolveConfig(
      { configFile: path.join(WEB_ROOT, 'vite.config.ts'), root: path.join(WEB_ROOT, 'src/ui') },
      'serve'
    )
  } finally {
    if (saved !== undefined) process.env.DEV_HOST = saved
  }
  const bare = await resolveConfig(
    { configFile: false, root: WEB_ROOT, logLevel: 'silent' },
    'serve'
  )
  viteDefaults = bare.server.fs.deny
}, 60_000)

describe('the dev server', () => {
  it("keeps every one of Vite's default denials", () => {
    expect(viteDefaults.length).toBeGreaterThan(0)
    expect(config.server.fs.deny).toEqual(expect.arrayContaining(viteDefaults))
  })

  it.each([
    'apps/web/.dev.vars',
    'apps/web/.dev.vars.tunnel',
    'apps/web/.dev.vars.staging',
    'apps/web/.provision.env',
    'apps/web/.provision.env.staging',
    '.provision.env',
    'apps/web/.env',
  ])('refuses %s', file => {
    expect(isFileLoadingAllowed(config, path.join(REPO_ROOT, file))).toBe(false)
  })

  it('still serves an ordinary source file', () => {
    expect(isFileLoadingAllowed(config, path.join(WEB_ROOT, 'src/ui/main.tsx'))).toBe(true)
  })

  it('listens on loopback unless DEV_HOST opts in', () => {
    expect(config.server.host).toBe('127.0.0.1')
  })
})
