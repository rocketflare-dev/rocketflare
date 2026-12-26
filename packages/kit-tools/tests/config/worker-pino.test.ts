/**
 * The Worker's environment gets pino's browser build and no other does, through `uiBuildReport`
 * alone: an app's `vite.config.ts` names nothing for it. Over a fake pino, whose two builds say
 * which one they are.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createBuilder } from 'vite'
import { afterAll, expect, it } from 'vitest'
import { uiBuildReport } from '../../src/design/ui-build-report.mjs'

const root = mkdtempSync(path.join(tmpdir(), 'rf-worker-pino-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function write(file: string, text: string) {
  const at = path.join(root, file)
  mkdirSync(path.dirname(at), { recursive: true })
  writeFileSync(at, text)
}

it('gives the Worker the browser build, and leaves pino/… and every other environment alone', async () => {
  write('node_modules/pino/package.json', JSON.stringify({ name: 'pino', main: './pino.js' }))
  write('node_modules/pino/pino.js', 'export default "node build"')
  write('node_modules/pino/browser.js', 'export default "browser build"')
  write('node_modules/pino/file.js', 'export default "another file"')
  write(
    'entry.js',
    'import pino from "pino"; import file from "pino/file.js"; console.log(pino, file)'
  )
  const environment = (name: string) => ({
    consumer: 'server' as const,
    resolve: { noExternal: true as const },
    build: {
      outDir: path.join(root, 'dist', name),
      rolldownOptions: {
        input: path.join(root, 'entry.js'),
        output: { entryFileNames: 'entry.js' },
      },
    },
  })
  const report = uiBuildReport({ webDir: root })
  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    // The client's half writes the app's theme list and the report, which this has no app for.
    plugins: [
      {
        name: 'worker-half',
        applyToEnvironment: env =>
          env.name === 'worker' ? report.applyToEnvironment?.(env) || false : false,
      },
    ],
    environments: { worker: environment('worker'), other: environment('other') },
  })
  const built = async (name: string) => {
    const env = builder.environments[name]
    if (!env) throw new Error(`no environment ${name}`)
    await builder.build(env)
    return readFileSync(path.join(root, 'dist', name, 'entry.js'), 'utf8')
  }
  const worker = await built('worker')
  expect(worker).toContain('browser build')
  expect(worker).not.toContain('node build')
  expect(worker).toContain('another file')
  expect(await built('other')).toContain('node build')
})
