/** `openTestPostgres`: Docker is asked for only when no Postgres answers where the tests connect. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openTestPostgres } from '../../src/gate/test-server.mjs'

const LOCAL = process.env.DATABASE_URL as string
let root: string
let asked: string

/** A checkout whose tests connect to `url`, and a `docker` that notes that it was called and fails. */
function checkout(url: string) {
  writeFileSync(path.join(root, 'apps/web/.env.test'), `DATABASE_URL=${url}\n`)
  writeFileSync(
    path.join(root, 'apps/web/docker-compose.test.yml'),
    `services:\n  postgres-test:\n    ports:\n      - "${new URL(url).port}:5432"\n`
  )
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'rf-test-server-'))
  asked = path.join(root, 'docker-was-asked')
  mkdirSync(path.join(root, 'apps/web'), { recursive: true })
  mkdirSync(path.join(root, 'bin'))
  writeFileSync(path.join(root, 'bin/docker'), `#!/bin/sh\necho "$@" >> "${asked}"\nexit 1\n`)
  chmodSync(path.join(root, 'bin/docker'), 0o755)
  vi.stubEnv('PATH', `${path.join(root, 'bin')}:${process.env.PATH}`)
  vi.stubEnv('DATABASE_URL', '')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

it('uses the Postgres that answers, and never asks Docker', async () => {
  checkout(LOCAL)
  expect(await openTestPostgres(root)).toMatchObject({
    lines: [expect.stringContaining('already running')],
  })
  expect(existsSync(asked)).toBe(false)
})

it('asks Docker when nothing answers, and says what to do when it is not there', async () => {
  const server: Server = createServer()
  const port = await new Promise<number>(resolve =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port))
  )
  await new Promise(resolve => server.close(resolve))
  checkout(`postgresql://test:test@127.0.0.1:${port}/app_test`)
  expect(await openTestPostgres(root)).toMatchObject({
    problem: expect.stringContaining('Docker is not there to start one'),
  })
  expect(existsSync(asked)).toBe(true)
})
