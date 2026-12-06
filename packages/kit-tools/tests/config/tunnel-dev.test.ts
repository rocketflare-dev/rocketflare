/**
 * `pnpm dev:tunnel` must hand the Worker the tunnel's public URL as `APP_URL`, or every OAuth
 * redirect and discovery document it serves names localhost. The dev Worker runs inside Vite and
 * reads `.dev.vars` over everything but `.dev.vars.<CLOUDFLARE_ENV>`, so the run writes that copy
 * with `APP_URL` replaced and selects it.
 */
import { describe, expect, it } from 'vitest'
import { TUNNEL_DEV_VARS, tunnelDevEnv, tunnelDevVarsText } from '../../src/dev/tunnel-dev.mjs'
import { readDevVars } from '../../src/setup/bootstrap-lib.mjs'

describe('pnpm dev:tunnel', () => {
  it('copies .dev.vars with APP_URL set to the tunnel origin, every other line kept', () => {
    const text = tunnelDevVarsText(
      'APP_ENV=development\nAPP_URL=http://localhost:3000\nDATABASE_URL=postgres://x\n',
      'https://dev.example.test/some/path'
    )
    expect(text).toMatch(/^# GENERATED/)
    expect(readDevVars(text)).toEqual({
      APP_ENV: 'development',
      APP_URL: 'https://dev.example.test',
      DATABASE_URL: 'postgres://x',
    })
  })

  it('adds APP_URL when .dev.vars has none', () => {
    expect(readDevVars(tunnelDevVarsText('', 'https://dev.example.test')).APP_URL).toBe(
      'https://dev.example.test'
    )
  })

  it('selects the copy through CLOUDFLARE_ENV, whose name is the file suffix', () => {
    const env = tunnelDevEnv()
    expect(TUNNEL_DEV_VARS).toBe(`.dev.vars.${env.CLOUDFLARE_ENV}`)
  })
})
