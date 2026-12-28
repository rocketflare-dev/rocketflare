/**
 * `packages/kit-tools/src/setup/dev-ports.mjs` — the one reader of the local dev port that Vite, the
 * dev supervisor, the bootstrap and the seed share. Unset means the kit's :3000; the shell beats
 * `apps/web/.dev.vars`; a value that is not a port throws rather than silently landing on a
 * default. `DEV_UI_PORT` is read as an alias for one release, `DEV_API_PORT` is retired: both say so.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  devAllowedHosts,
  devHost,
  devPort,
  resolveDevAllowedHosts,
  resolveDevHost,
  resolveDevPort,
} from '../../src/setup/dev-ports.mjs'

describe('resolveDevPort', () => {
  it('says when APP_URL was left on another port, and only for an address on this machine', () => {
    const notes = (APP_URL: string, env = {}) => resolveDevPort(env, { APP_URL }).notes
    expect(notes('http://localhost:3000', { DEV_PORT: '3217' })).toEqual([
      expect.stringContaining('http://localhost:3217'),
    ])
    expect(notes('http://localhost:3000')).toEqual([])
    expect(notes('https://app.example.com', { DEV_PORT: '3217' })).toEqual([])
  })

  it('defaults to :3000 with nothing to say', () => {
    expect(resolveDevPort({}, {})).toEqual({ port: 3000, notes: [] })
    expect(resolveDevPort()).toEqual({ port: 3000, notes: [] })
  })

  it('reads DEV_PORT from .dev.vars, the shell winning, a blank value counting as unset', () => {
    expect(resolveDevPort({}, { DEV_PORT: '5199' }).port).toBe(5199)
    expect(resolveDevPort({ DEV_PORT: '4000' }, { DEV_PORT: '5199' }).port).toBe(4000)
    expect(resolveDevPort({ DEV_PORT: ' ' }, { DEV_PORT: '' }).port).toBe(3000)
  })

  it('reads DEV_UI_PORT as an alias, with a note, and DEV_PORT over it', () => {
    const alias = resolveDevPort({}, { DEV_UI_PORT: '5199' })
    expect(alias.port).toBe(5199)
    expect(alias.notes.join('\n')).toMatch(/DEV_UI_PORT is now DEV_PORT/)
    expect(resolveDevPort({}, { DEV_UI_PORT: '5199', DEV_PORT: '4100' })).toEqual({
      port: 4100,
      notes: [],
    })
  })

  it('names a retired DEV_API_PORT and ignores it', () => {
    const r = resolveDevPort({}, { DEV_API_PORT: '8799' })
    expect(r.port).toBe(3000)
    expect(r.notes.join('\n')).toMatch(/DEV_API_PORT is retired and ignored/)
  })

  it('throws on a value that is not a port, naming the key', () => {
    for (const value of ['abc', '0', '70000', '3.5', '-1']) {
      expect(() => resolveDevPort({ DEV_PORT: value }), value).toThrow(/DEV_PORT/)
    }
    expect(() => resolveDevPort({ DEV_UI_PORT: 'x' })).toThrow(/DEV_UI_PORT/)
  })
})

describe('resolveDevAllowedHosts', () => {
  it('is empty when unset', () => {
    expect(resolveDevAllowedHosts({}, {})).toEqual([])
  })

  it('splits, trims and dedupes a comma-separated list; the shell wins', () => {
    expect(
      resolveDevAllowedHosts(
        {},
        { DEV_ALLOWED_HOSTS: ' a.example.com, ,b.example.com,a.example.com' }
      )
    ).toEqual(['a.example.com', 'b.example.com'])
    expect(
      resolveDevAllowedHosts({ DEV_ALLOWED_HOSTS: 'shell.example' }, { DEV_ALLOWED_HOSTS: 'file' })
    ).toEqual(['shell.example'])
  })
})

describe('resolveDevHost', () => {
  it('listens on IPv4 loopback only when DEV_HOST is unset or blank', () => {
    expect(resolveDevHost({}, {})).toEqual({ host: '127.0.0.1', network: false })
    expect(resolveDevHost()).toEqual({ host: '127.0.0.1', network: false })
    expect(resolveDevHost({ DEV_HOST: ' ' }, { DEV_HOST: '' })).toEqual({
      host: '127.0.0.1',
      network: false,
    })
  })

  it('opens every interface only when asked, and says it is on the network', () => {
    expect(resolveDevHost({}, { DEV_HOST: 'true' })).toEqual({ host: true, network: true })
    expect(resolveDevHost({ DEV_HOST: '0.0.0.0' })).toEqual({ host: '0.0.0.0', network: true })
    expect(resolveDevHost({ DEV_HOST: '192.168.1.20' })).toEqual({
      host: '192.168.1.20',
      network: true,
    })
  })

  it('a loopback DEV_HOST stays off the network; the shell wins', () => {
    for (const host of ['127.0.0.1', '::1', 'localhost']) {
      expect(resolveDevHost({ DEV_HOST: host }).network, host).toBe(false)
    }
    expect(resolveDevHost({ DEV_HOST: '127.0.0.1' }, { DEV_HOST: 'true' })).toEqual({
      host: '127.0.0.1',
      network: false,
    })
  })
})

describe('devPort / devAllowedHosts over a .dev.vars file', () => {
  let dir = ''
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })
  const devVarsFile = (text: string) => {
    dir = mkdtempSync(path.join(tmpdir(), 'dev-ports-'))
    const file = path.join(dir, '.dev.vars')
    writeFileSync(file, text)
    return file
  }

  it('reads the file, ignoring commented keys', () => {
    const file = devVarsFile('# DEV_PORT=1111\nDEV_PORT="5199"\nDEV_ALLOWED_HOSTS=x.example\n')
    expect(devPort({ env: {}, devVarsFile: file }).port).toBe(5199)
    expect(devAllowedHosts({ env: {}, devVarsFile: file })).toEqual(['x.example'])
    expect(devPort({ env: { DEV_PORT: '9000' }, devVarsFile: file }).port).toBe(9000)
  })

  it('reads DEV_HOST from the file, the shell winning', () => {
    const file = devVarsFile('DEV_HOST=true\n')
    expect(devHost({ env: {}, devVarsFile: file })).toEqual({ host: true, network: true })
    expect(devHost({ env: { DEV_HOST: 'localhost' }, devVarsFile: file }).network).toBe(false)
  })

  it('falls back to the defaults when there is no .dev.vars yet', () => {
    const missing = path.join(tmpdir(), 'no-such-dir-dev-ports', '.dev.vars')
    expect(devPort({ env: {}, devVarsFile: missing })).toEqual({ port: 3000, notes: [] })
    expect(devAllowedHosts({ env: {}, devVarsFile: missing })).toEqual([])
    expect(devHost({ env: {}, devVarsFile: missing })).toEqual({
      host: '127.0.0.1',
      network: false,
    })
  })
})
