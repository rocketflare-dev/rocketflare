/**
 * The kit's own startup graph: what the kit loads on first use stays off Worker startup in the
 * bare kit (CONCEPTS §10, "Worker startup"). The real Worker build of this tree, with the kit's
 * lazy libraries added to the never-at-startup list under `banMode: 'fail'`, must pass the real
 * check; a static import of any of them anywhere fails it, naming the chain. Each library must also
 * be in the build, behind an `import()`, or the test would pass on a tree that dropped it. Kit-only:
 * it builds the kit's own tree, and a copy's own code may load what it likes. About 2 s.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const out = mkdtempSync(path.join(tmpdir(), 'startup-kit-'))
afterAll(() => rmSync(out, { recursive: true, force: true }))

/** Loaded on first use: a model call, `/mcp`'s first call, a stream's first AG-UI event. */
const LAZY = ['@anthropic-ai/sdk', '@modelcontextprotocol/server', '@ag-ui/encoder', '@ag-ui/proto']

/**
 * The one line a build prints that is not the build's: wrangler names a checkout's `.dev.vars`
 * (any developer's checkout has one). Everything else a build prints still fails the test.
 */
const DEV_VARS_LINE = /^Using secrets defined in \S*\.dev\.vars\S*\n?/gm

const node = (args: string[]) => {
  const r = spawnSync(process.execPath, args, { cwd: REPO, encoding: 'utf8', timeout: 120_000 })
  return { status: r.status, output: `${r.stdout}${r.stderr}`.replace(DEV_VARS_LINE, '') }
}

describe("the bare kit's startup graph", () => {
  it('holds none of the libraries the kit loads on first use, though the build has each', () => {
    const built = node([
      path.join(__dirname, 'fixtures/startup-ban/build.mjs'),
      out,
      'fail',
      '--bare',
      `--never=${LAZY.join(',')}`,
    ])
    expect(built.output).toBe('')
    expect(built.status).toBe(0)
    const check = node([
      path.join(REPO, 'packages/kit-tools/bin/check-worker-bundle.mjs'),
      path.join(out, 'api'),
    ])
    expect(check.output).toContain('✔ worker bundle: nothing banned at startup')
    expect(check.status).toBe(0)

    const report = JSON.parse(readFileSync(path.join(out, 'worker-build.json'), 'utf8')) as {
      chunks: { modules: { id: string }[] }[]
    }
    const ids = report.chunks.flatMap(c => c.modules.map(m => m.id))
    for (const lib of LAZY) {
      expect(
        ids.some(id => id.includes(`/node_modules/${lib}/`)),
        `${lib} is in the build`
      ).toBe(true)
    }
  }, 120_000)
})
