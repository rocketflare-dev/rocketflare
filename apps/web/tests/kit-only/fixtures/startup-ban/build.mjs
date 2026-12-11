/**
 * Builds the Worker environment alone into `<out>/api` (argv[2]) with `page.ts` imported
 * statically at the top of `src/worker.ts`, as a plugin's page would be: the kit-only end-to-end
 * test of the never-at-startup list (`../../worker-startup-ban.test.ts`). argv[3], when given, is
 * the `banMode` the build reports under: a second `workerBuildReport()` after the app's, which
 * writes the report last, as an app that set it in `vite.config.ts` would. `--bare` leaves `page.ts`
 * out (the kit's own startup graph, `../../worker-startup-kit.test.ts`); `--never=a,b` adds to the
 * second report's never-at-startup list. The checkout's own `dist/` is not touched: the client is
 * not built, and the report lands beside `<out>/api`.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { workerBuildReport } from '@rocketflare/kit-tools/deploy/worker-build-report'
import { createBuilder } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const web = path.resolve(here, '../../../..')
const [outArg, ...rest] = process.argv.slice(2)
const out = path.resolve(outArg)
const banMode = rest.find(a => !a.startsWith('--'))
const bare = rest.includes('--bare')
const never = (rest.find(a => a.startsWith('--never='))?.slice('--never='.length) ?? '')
  .split(',')
  .filter(Boolean)
const page = path.join(here, 'page.ts')
const worker = path.join(web, 'src/worker.ts')

const inject = {
  name: 'startup-ban-fixture',
  enforce: 'pre',
  transform(code, id) {
    if (id === worker) return `import ${JSON.stringify(page)};\n${code}`
  },
}

const builder = await createBuilder({
  configFile: path.join(web, 'vite.config.ts'),
  root: path.join(web, 'src/ui'),
  logLevel: 'error',
  plugins: [
    ...(bare ? [] : [inject]),
    ...(banMode ? [workerBuildReport({ webDir: web, banMode, neverAtStartup: never })] : []),
  ],
  environments: { worker: { build: { outDir: path.join(out, 'api'), emptyOutDir: true } } },
})
await builder.build(builder.environments.worker)
