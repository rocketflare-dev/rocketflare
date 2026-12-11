/**
 * The never-at-startup list end to end: the real Worker build (the app's `vite.config.ts`, the
 * report plugin in it) with a fixture page that statically imports `react-dom/server` at the top
 * of `src/worker.ts`, then the real check, `packages/kit-tools/bin/check-worker-bundle.mjs`, which
 * must fail naming the chain of importers under `banMode: 'fail'`, and pass printing it under the
 * app's `'report'`. The package tests prove the rules on fixture trees;
 * this proves the build wires them (the report written, the subpath resolved from the installed
 * package, the chain read from the module graph). Kit-only: it builds the kit's own tree. About
 * 2 s a build: the Worker environment alone, written outside the checkout's `dist/`.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const out = mkdtempSync(path.join(tmpdir(), 'startup-ban-'))
afterAll(() => rmSync(out, { recursive: true, force: true }))

/**
 * The one line a build prints that is not the build's: wrangler names a checkout's `.dev.vars`
 * (any developer's checkout has one). Everything else a build prints still fails the test.
 */
const DEV_VARS_LINE = /^Using secrets defined in \S*\.dev\.vars\S*\n?/gm

const node = (args: string[]) => {
  const r = spawnSync(process.execPath, args, { cwd: REPO, encoding: 'utf8', timeout: 120_000 })
  return { status: r.status, output: `${r.stdout}${r.stderr}`.replace(DEV_VARS_LINE, '') }
}

const CHAIN =
  'react-dom/server is loaded at Worker startup: virtual:cloudflare/worker-entry → apps/web/src/worker.ts → apps/web/tests/kit-only/fixtures/startup-ban/page.ts → react-dom/server.edge.js — load it with import() where it is used'

/** Builds the fixture (under `banMode`, or the app's own when none) and runs the check on it. */
const buildAndCheck = (banMode?: 'fail') => {
  const built = node([
    path.join(__dirname, 'fixtures/startup-ban/build.mjs'),
    out,
    ...(banMode ? [banMode] : []),
  ])
  expect(built.output).toBe('')
  expect(built.status).toBe(0)
  return node([
    path.join(REPO, 'packages/kit-tools/bin/check-worker-bundle.mjs'),
    path.join(out, 'api'),
  ])
}

describe('a banned library imported statically', () => {
  it("fails the build under banMode 'fail', naming react-dom/server and the chain", () => {
    const check = buildAndCheck('fail')
    expect(check.status).toBe(1)
    expect(check.output).toContain(CHAIN)
  }, 120_000)

  it("is reported with the chain under the app's banMode 'report', and the build passes", () => {
    const check = buildAndCheck()
    expect(check.status).toBe(0)
    expect(check.output).toContain(`⚠ ${CHAIN} (reported only: banMode 'report')`)
    // A copy with published plugins installed may report more than the fixture's.
    expect(check.output).toMatch(/✔ worker bundle: \d+ banned at startup, reported only/)
    expect(check.output).not.toContain('none found')
  }, 120_000)
})
