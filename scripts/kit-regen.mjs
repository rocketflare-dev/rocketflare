#!/usr/bin/env node
/**
 * Every file the kit repository generates from its packages, in one pass and in the one order that
 * works, so a change to `packages/kit-*` (or to the lists in `scripts/lib/kit-packages.mjs`) is
 * followed by one command:
 *
 *     pnpm kit:regen            write every generated file that is out of date
 *     pnpm kit:regen --check    write nothing; list the stale files and exit 1 (kit.yml's Kit checks)
 *
 * The steps, in order (`STEPS`):
 *
 * 1. `layout`: the 0.x paths (`scripts/codemod/layout-0x-paths.json`) and each package's
 *    `exports`, from the layout and the lists (`node scripts/codemod/layout.mjs --write`).
 * 2. `ledger`: `packages/kit-tools/ledger/<package>.json` (`pnpm kit:ledger`), which reads the `exports` above.
 * 3. `plugin-api`: `packages/kit-tools/plugin-surface.json` and `docs/plugin-api.md`
 *    (`node packages/kit-tools/bin/plugin-api-doc.mjs`).
 * 4. `sdk-reference`: the kit SDK's and test kit's references, `docs/kit-sdk/<subpath>.md` and
 *    `docs/kit-testkit/<subpath>.md`, which `docs/plugin-api.md` links to (the same command).
 * 5. `example-plugin`: the vendored reference plugin's `plugin.json` `uses`
 *    (`pnpm plugin export example-feature --in-place`), a package file.
 * 6. `manifest`: `packages/kit-tools/release.json` (`pnpm kit:manifest`), LAST: it hashes every
 *    package file, the ones the steps above write included.
 *
 * Every step writes its files the way Biome prints them (or into a path Biome ignores), so no
 * `pnpm lint:fix` follows. Not here, on purpose: the `kit:boundaries` baselines (they only shrink,
 * by a deliberate `--update`), the thin-pages baseline, `docs/roles-table.md`, migrations and
 * `worker-configuration.d.ts` (`CONTRIBUTING.md`, "Generated files and the command that writes
 * them").
 *
 * `--check` reads the tree as it is: a step after a stale one computes from the files on disk, and
 * `release.json` is listed whenever an earlier step would change a file under `packages/`.
 *
 * Kit repository only (`kitOnly`): a copy has no ledger, no manifest to write and no plugin API to
 * publish. Exit codes: 0 ok · 1 stale (`--check`) · 2 error.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EXAMPLE_PLUGIN = 'packages/plugin-example-feature'
const RELEASE_MANIFEST = 'packages/kit-tools/release.json'

/** A generator module of THIS checkout; the tree it reads is the `root` a step is given. */
const load = rel => import(pathToFileURL(path.join(REPO_ROOT, rel)).href)
const relative = (root, file) =>
  (path.isAbsolute(file) ? path.relative(root, file) : file).split(path.sep).join('/')

/**
 * The steps, each `{ id, command, outputs(root) }`: `outputs` resolves to `[[file, text]]`, every
 * file it owns with the bytes it should hold (relative to `root`), and writes nothing; it throws
 * when the step refuses to generate. Modules are loaded per step, so importing this file is cheap.
 */
export const STEPS = Object.freeze([
  {
    id: 'layout',
    command: 'node scripts/codemod/layout.mjs --write',
    async outputs(root) {
      const { layoutOutputs } = await load('scripts/codemod/layout.mjs')
      const { outputs, problems } = await layoutOutputs(root)
      if (problems.length > 0)
        throw new Error(`${problems.length} layout problem(s):\n  ${problems.join('\n  ')}`)
      return outputs
    },
  },
  {
    id: 'ledger',
    command: 'pnpm kit:ledger',
    // The ledger's programs read this checkout (its tsconfigs), whatever `root` is.
    async outputs(_root) {
      const { generate, render } = await load('scripts/kit-ledger.mjs')
      const result = generate()
      // A shape the walk could not write canonically hashes text that is not a contract.
      const fallbacks = result.rows.filter(r => r.fallbacks.length > 0)
      if (fallbacks.length > 0)
        throw new Error(
          `the walk could not write ${fallbacks.length} shape(s); fix the walk or the source:\n  ${fallbacks.map(r => `${r.key}: ${r.fallbacks.join(', ')}`).join('\n  ')}`
        )
      return render(result)
    },
  },
  {
    id: 'plugin-api',
    command: 'node packages/kit-tools/bin/plugin-api-doc.mjs',
    async outputs(root) {
      const { surfaceOutputs } = await load('packages/kit-tools/bin/plugin-api-doc.mjs')
      return surfaceOutputs(root).outputs.map(([file, text]) => [relative(root, file), text])
    },
  },
  {
    id: 'sdk-reference',
    command: 'node packages/kit-tools/bin/plugin-api-doc.mjs',
    async outputs(root) {
      const { referenceOutputs } = await load('packages/kit-tools/bin/plugin-api-doc.mjs')
      return referenceOutputs(root).outputs.map(([file, text]) => [relative(root, file), text])
    },
  },
  {
    id: 'example-plugin',
    command: 'pnpm plugin export example-feature --in-place',
    async outputs(root) {
      const dir = path.join(root, EXAMPLE_PLUGIN)
      // `pnpm examples remove` may have taken it: nothing to export.
      if (!existsSync(path.join(dir, 'plugin.json'))) return []
      const { exportPackage, packageUses } = await load(
        'packages/kit-tools/src/plugins/package/plugin-package.mjs'
      )
      const { formatJson } = await load('packages/kit-tools/src/repository/json-format.mjs')
      // The kit's own manifest seals the vendored example: no release.json of its own.
      const { pluginJson } = exportPackage(dir, { uses: packageUses(dir), release: false })
      return [[`${EXAMPLE_PLUGIN}/plugin.json`, formatJson(pluginJson)]]
    },
  },
  {
    id: 'manifest',
    command: 'pnpm kit:manifest',
    after: 'packages',
    async outputs(root) {
      const { releaseManifestState } = await load('scripts/kit-manifest.mjs')
      return [[RELEASE_MANIFEST, releaseManifestState(root).next]]
    },
  },
])

/**
 * Run `steps` over `root`. Writing, each step's stale files are written before the next step reads
 * the tree. Checking (`check`), nothing is written, and a step marked `after: 'packages'` is stale
 * too when an earlier one would change a file under `packages/`. `{ stale: [{ step, file }] }`, in
 * step order: the files written, or, with `check`, the files that would be.
 */
export async function regen({ root = REPO_ROOT, check = false, steps = STEPS, log = () => {} }) {
  const stale = []
  for (const step of steps) {
    const outputs = await step.outputs(root)
    const mine = outputs.filter(([file, text]) => {
      const abs = path.join(root, file)
      return !existsSync(abs) || readFileSync(abs, 'utf8') !== text
    })
    if (
      check &&
      step.after === 'packages' &&
      mine.length === 0 &&
      stale.some(s => s.file.startsWith('packages/'))
    )
      mine.push(...outputs)
    for (const [file, text] of mine) {
      if (!check) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        writeFileSync(path.join(root, file), text)
      }
      stale.push({ step: step.id, file })
    }
    log(
      `${check && mine.length > 0 ? '✖' : '✔'} ${step.id}: ${
        mine.length === 0
          ? 'up to date'
          : `${check ? 'stale' : 'wrote'} ${mine.map(([f]) => f).join(', ')}`
      }`
    )
  }
  return { stale }
}

async function main(argv) {
  const check = argv.includes('--check')
  const unknown = argv.filter(a => a !== '--check')
  if (unknown.length > 0) {
    console.error(`kit:regen: unknown argument ${unknown[0]} (usage: pnpm kit:regen [--check])`)
    return 2
  }
  const { isKitRepository } = await load('packages/kit-tools/src/repository/kit-repository.mjs')
  if (!isKitRepository(REPO_ROOT)) {
    console.error('kit:regen: this is not the kit repository; a copy receives these files.')
    return 2
  }
  const { stale } = await regen({ check, log: line => console.log(line) })
  if (!check) {
    console.log(
      stale.length === 0
        ? '✔ every generated file is up to date'
        : `✔ wrote ${stale.length} file(s): commit them with the change`
    )
    return 0
  }
  if (stale.length === 0) {
    console.log('✔ every generated file is up to date')
    return 0
  }
  console.error(
    `✖ ${stale.length} generated file(s) out of date:\n${stale.map(s => `  ${s.file}  (${STEPS.find(x => x.id === s.step)?.command ?? s.step})`).join('\n')}\nRun \`pnpm kit:regen\` and commit what it writes.`
  )
  return 1
}

if (isEntry(import.meta.url)) {
  main(process.argv.slice(2)).then(
    code => {
      process.exitCode = code
    },
    error => {
      console.error(`kit:regen: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 2
    }
  )
}
