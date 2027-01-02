/**
 * `.github/workflows/kit.yml` — the kit's OWN checks, which no copy carries (`kitOnly`). What it
 * promises lives only in YAML, so it is pinned here: the renamed copy and the CI plugins are
 * gated with the same `pnpm gate` a copy runs, and the checks that are only the kit's business (the published
 * plugin API, the vendored plugin's audit, the porting note, `defaultPlugins`) run beside them.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const KIT = readFileSync(path.join(REPO_ROOT, '.github/workflows/kit.yml'), 'utf8')

/** The text of one job: from `  <id>:` to the next two-space key. */
function job(id: string): string {
  const lines = KIT.split('\n')
  const start = lines.indexOf(`  ${id}:`)
  expect(start, `job ${id}`).toBeGreaterThan(-1)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(l => /^ {0,2}[\w-]+:/.test(l))
  return (end === -1 ? rest : rest.slice(0, end)).join('\n')
}

describe('kit.yml', () => {
  it('runs on pull requests only (a push to main runs ci.yml), and is never a deploy precondition', () => {
    expect(KIT).toMatch(/\non:\n {2}pull_request:\n\n/)
    expect(KIT).not.toMatch(/^ {2}push:/m)
    // Nothing reads a push's previous commit any more.
    expect(KIT).not.toContain('github.event.before')
    expect(KIT).not.toMatch(/workflow_call/)
    const deploy = readFileSync(path.join(REPO_ROOT, '.github/workflows/deploy.yml'), 'utf8')
    expect(deploy).not.toMatch(/uses: \.\/\.github\/workflows\/kit\.yml/)
  })

  it('kit-checks: the porting note, the generated files, the plugin audit, the CI plugins', () => {
    const checks = job('kit-checks')
    expect(checks).toContain('node packages/kit-tools/bin/release-check.mjs --unreleased')
    // The published plugin API, the ledger, the release manifest and the rest, in one pass
    // (scripts/kit-regen.mjs), and the ledger's registry independence beside it.
    expect(checks).toMatch(
      /node scripts\/kit-regen\.mjs --check\n\s+node scripts\/kit-ledger\.mjs --registries/
    )
    expect(checks).toContain('node packages/kit-tools/bin/plugin.mjs check')
    // A malformed entry fails a check the merge requires.
    expect(checks).toMatch(/node scripts\/default-plugins\.mjs --ci\n/)
    // Which copy jobs the change reaches: each job's `if:` reads its own output
    // (scripts/lib/job-paths.mjs; tests/kit-only/job-paths.test.ts).
    const decides = job('copy-jobs')
    expect(decides).toContain('node scripts/default-plugins.mjs --ci --github-output')
    expect(decides).toContain('node scripts/job-paths.mjs --base "$BASE" --github-output')
    expect(decides).not.toContain('pnpm install')
    expect(decides).toContain(`plugins: $\{{ steps.paths.outputs.plugins }}`)
  })

  it('renamed: renames to a hyphenated slug, proves the kit-only files are gone, runs pnpm gate', () => {
    const renamed = job('renamed')
    expect(renamed).toContain('node packages/kit-tools/bin/rename.mjs my-app')
    // No lock: the rename writes none, and `--lock` is a no-op kept for older scripts.
    expect(renamed).not.toContain('rename.mjs --lock')
    // Every kitOnly path, read from the manifest in the job itself, plus the wiring that calls one.
    expect(renamed).toContain('require("./packages/kit-tools/kit.json").kitOnly')
    expect(renamed).toMatch(/changelog-nudge\|release-site-nudge/)
    expect(renamed).toContain('scripts["kit:release"]')
    // The kit-only claim that a copy carries no kit-only file runs in the copy's own gate.
    expect(renamed).toContain(
      'git show HEAD:apps/web/tests/kit-only/kit-tools/checkout-manifest.test.ts \\\n' +
        '            > apps/web/tests/config/kit-tools/checkout-manifest.test.ts'
    )
  })

  it('renamed: checks the copy with its examples, removes them with one command, migrates, runs pnpm gate', () => {
    const renamed = job('renamed')
    const at = (text: string) => {
      const i = renamed.indexOf(text)
      expect(i, text).toBeGreaterThan(-1)
      return i
    }
    // What the removal deletes is linted, compiled and tested before it goes.
    const before = at('pnpm gate verify lint typecheck')
    expect(at("echo 'apps/web/src/plugins/example-feature/**'")).toBeGreaterThan(before - 200)
    expect(at('TEST_FILES_FROM="$RUNNER_TEMP/example-tests.txt" pnpm test')).toBeGreaterThan(before)
    expect(at('pnpm examples remove --all --apply')).toBeGreaterThan(before)
    at('pnpm db:generate --name remove-examples')
    expect(renamed).toMatch(/- run: pnpm gate\s*$/)
  })

  it('exit: renames, edits a kit package directly, checks verify names the edit, runs every package test', () => {
    const exit = job('exit')
    expect(exit).toContain('node packages/kit-tools/bin/rename.mjs my-app')
    expect(exit).not.toContain('rename.mjs --lock')
    expect(exit).toContain('>> packages/kit-core/src/config.ts')
    expect(exit).toContain("grep -q 'edited .*packages/kit-core/src/config.ts'")
    // A design in the copy: a package test that reads the app's own fails here.
    expect(exit).toContain('> docs/design/04-stages.md')
    // No list: every kit package's tests over the fixture app, and the copy's own (`pnpm test
    // --kit all` behind kit:verify). Only `verify test`: its lint, typecheck and build are
    // renamed's (job-paths.test.ts).
    expect(exit).not.toContain('copy-tests')
    expect(exit).toMatch(/- run: TEST_KIT_PACKAGES=all pnpm gate verify test\s*$/)
  })

  it('plugins: installs the CI plugins (defaults + .github/ci-plugins.json), then the same gate', () => {
    const plugins = job('plugins')
    // GitHub reads a missing count as 0, so the count alone would skip the job when copy-jobs breaks.
    expect(plugins).toContain(
      "(needs.copy-jobs.result != 'success' || needs.copy-jobs.outputs.count != '0' &&"
    )
    // A job skipped by `if:` passes branch protection; a workflow `paths:` filter would not.
    expect(plugins).toContain("needs.copy-jobs.outputs.plugins != 'false'")
    expect(KIT).not.toMatch(/^ {4}paths(-ignore)?:/m)
    expect(plugins).toContain('node scripts/default-plugins.mjs --ci --tsv')
    expect(plugins).toMatch(/- run: TEST_FILES_FROM="\$RUNNER_TEMP\/copy-tests.txt" pnpm gate\s*$/)
  })

  it('never skips a gate step', () => {
    expect(KIT).not.toMatch(/pnpm gate[^\n]*--skip/)
  })

  it('is kitOnly, with the other two workflows a copy has no use for', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'packages/kit-tools/kit.json'), 'utf8')
    )
    expect(manifest.kitOnly).toEqual(
      expect.arrayContaining([
        '.github/workflows/kit.yml',
        '.github/workflows/plugin-ci.yml',
        '.github/workflows/plugin-matrix.yml',
      ])
    )
  })
})
