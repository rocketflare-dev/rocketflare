#!/usr/bin/env node
/**
 * Generate the kit's plugin surface from the declared entries (D31): `packages/kit-tools/plugin-surface.json`,
 * `docs/plugin-api.md`, the human-readable page beside it, and the kit SDK's reference
 * (`docs/kit-sdk/<subpath>.md`) and test kit's (`docs/kit-testkit/<subpath>.md`),
 * `../src/plugins/reference/sdk-reference.mjs`, which the page links to.
 *
 *     node packages/kit-tools/bin/plugin-api-doc.mjs            write every file
 *     node packages/kit-tools/bin/plugin-api-doc.mjs --check    exit 2 if any is out of date, write nothing
 *
 * **What it records.** One row per member the kit provides — its entry, its kind and its name —
 * plus the expanded members of the context family and the slot types (`RequestCtx.guard`), the
 * moved-symbol map, and the aliases a declared entry is also spelled with. It is what makes
 * compatibility an OBSERVATION rather than a prediction: a plugin's use is derived from its own
 * imports and the answer is the set difference `uses \ surface` (`packages/kit-tools/src/plugins/internal/surface.mjs`).
 *
 * **No signatures, and no type checker.** The names come from a parser (`oxc-parser`, through
 * `packages/kit-tools/src/repository/module-exports.mjs`), which follows the barrels' re-exports to each declaration's
 * syntax. A moved-symbol suggestion needs only a name; an agent wanting a kit-sdk signature reads
 * its reference page. `packages/kit-tools/tests/config/plugin-surface.test.ts` proves the parser lists exactly
 * what the type checker did.
 *
 * **Two files, one surface.** `plugin-surface.json` is the surface, and the only file `readLedger`
 * reads. `plugin-api.md` lists the entries and what a manifest writes outside a plugin's roots, for
 * a person; it carries no member list (the Markdown ledger it once ended with went in 0.48, #182).
 * The "what you want to do" index that used to open the document is hand-written in
 * `.claude/skills/rf-plugin/reference.md` now, and checked there.
 *
 * **A diff failure in CI means a file is stale, not that the gate is broken.** Run this script and
 * commit what it writes. It is the KIT's check (`.github/workflows/kit.yml`), not a copy's: the
 * surface is the kit's published plugin API, which protects plugins in other repositories.
 *
 * Exit codes: 0 ok · 1 error · 2 out of date (`--check`).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  readDeclaredSurface,
  renderSurfaceJson,
  SURFACE_JSON,
} from '../src/plugins/plugin-surface.mjs'
import {
  referenceOutputs as packageReferenceOutputs,
  REFERENCE_PACKAGES,
  SDK_REFERENCE_DIR,
  TESTKIT_REFERENCE_DIR,
} from '../src/plugins/reference/sdk-reference.mjs'
import { isEntry } from '../src/repository/repo-paths.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

// ---- rendering ---------------------------------------------------------------------------------

function renderHeader() {
  return `# The plugin API

**Generated. Do not edit.** \`node packages/kit-tools/bin/plugin-api-doc.mjs\` writes this file and
\`packages/kit-tools/plugin-surface.json\` from the source of the plugin entries, and the kit's CI
(\`.github/workflows/kit.yml\`) regenerates both and diffs them. **A diff failure means a file is
stale. Run the script and commit what it writes.**

A plugin is a package (\`packages/plugin-<id>/\`) that imports the kit's packages and nothing of the
app: **it imports the kit's PUBLIC subpaths, and receives everything else as injected context**
(\`ctx.units\`, \`ctx.contracts\`, \`ctx.platform\`, \`ctx.actor\`). The kit SDK,
\`@rocketflare/kit-sdk\`, is the surface written for it; the entries below are its subpaths and the
handful beside them a plugin reaches for. Any other public subpath of a kit package is importable too
(\`docs/CONCEPTS.md\` §21; every public name is a row of \`packages/kit-tools/ledger/\`). An internal or private module
never is: \`pnpm plugin check\` fails it (\`packages/kit-testkit/src/fixtures/plugins.ts\` holds the
rule, and every diagnostic carries the replacement import).

**How a plugin is held to a kit.** By name and by its own typecheck, nothing else. Its
\`plugin.json\` records \`uses\`, the kit names it imports (\`pnpm plugin export\` writes it), and
\`kit\`, the kit releases it builds on, as an npm range (\`">=1.0.0 <2"\`). \`pnpm plugin check\`
fails a name the kit's ledger does not have and warns on a deprecated one; a kit outside the range
is a report item, never a refusal. The kit's ledger and its deprecation rule (a public name is
deprecated in a released ledger before it is removed) are the promise.

- **What to import for a job** — "handle a request", "enqueue a job", "prove tenant isolation" —
  is the index in \`.claude/skills/rf-plugin/reference.md\` ("What you want to do").
- **A member's signature**: for a \`@rocketflare/kit-sdk\` or \`@rocketflare/kit-testkit\` entry, its page under \`${SDK_REFERENCE_DIR}/\` or \`${TESTKIT_REFERENCE_DIR}/\`
  (linked below: each export's signature and docblock, each interface's members); for any other
  entry, the entry's own file.
- **Every member, by entry** is \`packages/kit-tools/plugin-surface.json\`.
`
}

function renderEntries(entries) {
  // An entry of a package with a reference links to its page.
  const referenced = [
    ['@rocketflare/kit-sdk/', SDK_REFERENCE_DIR],
    ['@rocketflare/kit-testkit/', TESTKIT_REFERENCE_DIR],
  ]
  const cell = e => {
    const hit = referenced.find(([prefix]) => e.import.startsWith(prefix))
    if (!hit) return `\`${e.import}\``
    const docs = path.posix.relative('docs', hit[1])
    return `[\`${e.import}\`](${docs}/${e.import.slice(hit[0].length)}.md)`
  }
  const rows = entries.map(e => `| ${cell(e)} | \`${e.file}\` | ${e.role} |`)
  return `## The entries

| Import | File | For |
|---|---|---|
${rows.join('\n')}

**The registered types** (\`JobType\`, \`JobOf\`, \`AgentKey\`, \`AgentRun\`, \`FeatureName\`,
\`Subjects\`…) are \`@rocketflare/kit-contracts/registry/<module>\`. A merged value (the app's job
types, flags or agents) is read from the context, \`ctx.contracts\`, and in a test from
\`testContracts()\` (\`@rocketflare/kit-testkit/unit\`). The app's own \`@rocketflare/shared\` is the
app's. A published plugin never imports it (another app has none like it): its contracts are its
own \`contracts\` entry. An app-owned plugin package may (\`"@rocketflare/shared": "workspace:*"\` in
its \`package.json\`): the package-boundary lint allows it and \`plugin check\` does not warn on it,
so such a package is the app's and is not published as it stands. Helpers several of the app's own
plugins share live there, in a folder of the app's own (\`packages/shared/src/<name>/\`), never under
\`packages/shared/src/plugins/\`, which holds 0.x plugin trees.
`
}

/**
 * What a plugin reaches OUTSIDE the ledgered entries: its own seeded host files, and the manifest
 * slots that write beyond its four roots. Not ledgered — none of them is a kit symbol a release
 * could drop — but part of the contract, so stated here beside the entries.
 */
function renderOutsideRoots() {
  return `## Your own host files, and what the manifest writes outside your roots

- **\`@/host/<id>/*\`** — \`apps/web/src/host/<id>/\`, code the plugin seeded through \`hostFiles\`
  and the developer owns since (a generated content module, say). A plugin may import its OWN
  id's directory and no other (\`packages/kit-testkit/src/fixtures/plugins.ts\`); it resolves through the existing
  \`@/*\` alias, so no tsconfig, Vite or wrangler change. Not ledgered: the kit provides none of it.
- **\`skills\`** — \`skills/<dir>/\` → \`.claude/skills/<dir>/\`, \`<dir>\` being \`<id>\` or \`<id>-*\`.
  Replaced on upgrade, deleted on remove.
- **\`claudeHooks\`** — \`{ "<Event>": [{ "command", "matcher"?, "timeout"? }] }\`, merged into
  \`.claude/settings.json\`. A command is only \`node "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>"\`
  (plus plain flags) over a script one of its declared skills ships; the skill directory is how the
  plugin's entries are found again. Replaced on upgrade, removed exactly on remove.
- **\`hostFiles\`** — \`[{ "path", "from" }]\`, a file or a directory seeded into \`docs/<id>/\`,
  \`apps/web/public/<id>/\` or \`apps/web/src/host/<id>/\` only where absent. Never touched by
  upgrade, left in place by remove. \`apps/web/public/\` is served at \`/\` in dev and copied into
  \`dist/ui\` by the build (\`serveHostPublic\`): \`apps/web/public/<id>/x.png\` is \`/<id>/x.png\`. In a plugin package \`from\` is a package path (a \`seed/\`
  folder), and only the scaffold imports \`@/host/<id>/*\`: the assembly hands it to the engine.
- **\`content\`** — paths in those three places, a file or a folder, whose Markdown, JSON and pictures the
  app only shows. CI gates a pull request of nothing else as it gates documents: it runs the plugin's tests
  in the app and those that import or read the content, not the rest. So keep the content as data, loaded on
  first use and never imported as code, and ship a test in the scaffold that a generated file matches its source.
- **\`dev\`** and **\`appOwned\`** — the dev wiring the kit reads from the manifest
  (aliases, dev and build processes; \`.claude/skills/rf-plugin/reference.md\`, "The manifest"; \`coreEdits\` is
  refused), and paths inside the plugin's own roots that the developer owns
  (\`apps/web/src/plugins/KIT.md\`).
`
}

function renderMarkdown(surface) {
  const parts = [renderHeader(), renderEntries(surface.entries), renderOutsideRoots()]
  return `${parts
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`
}

// ---- main --------------------------------------------------------------------------------------

/**
 * The two files this script writes, as `{ outputs: [[file, text]], count }` with each file
 * absolute, under `root`. Nothing is written (`pnpm kit:regen` asks it in the kit repository).
 */
export function surfaceOutputs(root = REPO_ROOT) {
  const surface = readDeclaredSurface(root)
  return {
    outputs: [
      [path.join(root, 'docs/plugin-api.md'), renderMarkdown(surface)],
      [path.join(root, SURFACE_JSON), renderSurfaceJson(surface)],
    ],
    count: surface.members.length,
  }
}

/** The kit SDK's and test kit's reference pages, as `{ outputs: [[file, text]] }`, each file absolute. */
export function referenceOutputs(root = REPO_ROOT) {
  return {
    outputs: packageReferenceOutputs(root).map(([file, text]) => [path.join(root, file), text]),
  }
}

/** Pages under a reference folder that no subpath writes any more (a subpath removed). */
function orphanPages(outputs, root = REPO_ROOT) {
  const written = new Set(outputs.map(([file]) => file))
  const pagesUnder = dir =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true }).flatMap(d =>
          d.isDirectory()
            ? pagesUnder(path.join(dir, d.name))
            : d.name.endsWith('.md')
              ? [path.join(dir, d.name)]
              : []
        )
      : []
  return REFERENCE_PACKAGES.flatMap(p => pagesUnder(path.join(root, p.outDir))).filter(
    file => !written.has(file)
  )
}

function main(argv) {
  const check = argv.includes('--check')
  const surface = surfaceOutputs()
  const count = surface.count
  const outputs = [...surface.outputs, ...referenceOutputs().outputs]
  const stale = outputs.filter(
    ([file, text]) => !existsSync(file) || readFileSync(file, 'utf8') !== text
  )
  const orphans = orphanPages(outputs)
  const names = [...stale.map(([file]) => file), ...orphans]
    .map(file => path.relative(REPO_ROOT, file))
    .join(', ')

  if (check) {
    if (stale.length === 0 && orphans.length === 0) {
      console.log(`✔ the plugin surface is up to date (${count} members)`)
      return 0
    }
    console.error(`✖ ${names} out of date — run \`node packages/kit-tools/bin/plugin-api-doc.mjs\``)
    return 2
  }
  for (const [file, text] of stale) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  for (const file of orphans) rmSync(file)
  console.log(
    stale.length + orphans.length > 0
      ? `✔ wrote ${names} (${count} members)`
      : `✔ the plugin surface is up to date (${count} members)`
  )
  return 0
}

if (isEntry(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(`✖ ${error.message}`)
    process.exitCode = error.exitCode ?? 1
  }
}
