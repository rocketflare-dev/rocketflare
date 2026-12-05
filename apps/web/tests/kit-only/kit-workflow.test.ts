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
  it('runs on pull requests and pushes to main, and is never a deploy precondition', () => {
    expect(KIT).toMatch(/\non:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n/)
    expect(KIT).not.toMatch(/workflow_call/)
    const deploy = readFileSync(path.join(REPO_ROOT, '.github/workflows/deploy.yml'), 'utf8')
    expect(deploy).not.toMatch(/uses: \.\/\.github\/workflows\/kit\.yml/)
  })

  it('kit-checks: the porting note, the published plugin API, the plugin audit, the CI plugins', () => {
    const checks = job('kit-checks')
    expect(checks).toContain('node packages/kit-tools/bin/release-check.mjs --unreleased')
    expect(checks).toMatch(
      /node packages\/kit-tools\/bin\/plugin-api-doc\.mjs\n\s+git diff --exit-code -- docs\/plugin-api\.md docs\/plugin-surface\.json/
    )
    expect(checks).toContain('node packages/kit-tools/bin/plugin.mjs check')
    expect(checks).toContain('node scripts/default-plugins.mjs --ci --github-output')
    expect(checks).toContain('node scripts/kit-manifest.mjs --check')
  })

  it('renamed: renames to a hyphenated slug, proves the kit-only files are gone, runs pnpm gate', () => {
    const renamed = job('renamed')
    expect(renamed).toContain('node packages/kit-tools/bin/rename.mjs my-app')
    // The lock the rename writes after its install, so the gate's `kit:verify` checks it.
    expect(renamed).toContain('node packages/kit-tools/bin/rename.mjs --lock')
    // Every kitOnly path, read from the manifest in the job itself, plus the wiring that calls one.
    expect(renamed).toContain('require("./.rocketflare.json").kitOnly')
    expect(renamed).toMatch(/changelog-nudge\|release-site-nudge/)
    expect(renamed).toContain('scripts["kit:release"]')
    expect(renamed).toMatch(/- run: pnpm gate\s*$/)
  })

  it('examples-removed: renames, removes every example with one command, migrates, runs pnpm gate', () => {
    const removed = job('examples-removed')
    expect(removed).toContain('node packages/kit-tools/bin/rename.mjs my-app')
    expect(removed).toContain('pnpm examples remove --all --apply')
    expect(removed).toContain('pnpm db:generate --name remove-examples')
    expect(removed).toMatch(/- run: pnpm gate\s*$/)
  })

  it('exit: renames, ejects every package with one command, checks verify says so, runs pnpm gate', () => {
    const exit = job('exit')
    expect(exit).toContain('node packages/kit-tools/bin/rename.mjs my-app')
    expect(exit).toContain('node packages/kit-tools/bin/rename.mjs --lock')
    expect(exit).toMatch(/pnpm kit:own --all eject --reason "[^"]{20,}" --apply/)
    // Before the eject, the copy looks like a real one: moved test ports, its own code folder, a
    // replant record, and a saved patch that adds a file, which verify and its test must agree on.
    expect(exit).toContain('`"5433:5432"`, `"5743:5432"`')
    expect(exit).toContain('apps/web/src/my-app/lib')
    expect(exit).toContain('m.replanted = {')
    expect(exit).toMatch(/pnpm kit:own kit-core patch --kind change --reason "[^"]{20,}" --apply/)
    expect(exit).toContain('pnpm kit:own kit-core patch --save --apply')
    expect(exit).toContain("grep -q 'kit-core: patched, .*1 file of them added by it'")
    expect(exit).toContain(
      'TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/verify.test.ts'
    )
    expect(exit.indexOf('patch --save')).toBeLessThan(exit.indexOf('--all eject'))
    expect(exit).toContain("grep -q 'this app has left the kit'")
    expect(exit).toMatch(/- run: TEST_KIT_PACKAGES=all pnpm gate\s*$/)
  })

  it('plugins: installs the CI plugins (defaults + .github/ci-plugins.json), then the same gate', () => {
    const plugins = job('plugins')
    expect(plugins).toContain("needs.kit-checks.outputs.count != '0'")
    expect(plugins).toContain('node scripts/default-plugins.mjs --ci --tsv')
    expect(plugins).toMatch(/- run: pnpm gate\s*$/)
    // The driver seam is proven by the `driver` suite under both drivers in every gate; the whole
    // suite through the local proxy tested the proxy more than the seam, so no job runs it.
    expect(plugins).not.toContain('GATE_SUITE_DRIVER')
  })

  it('never skips a gate step', () => {
    expect(KIT).not.toMatch(/pnpm gate[^\n]*--skip/)
  })

  it('is kitOnly, with the other two workflows a copy has no use for', () => {
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
    expect(manifest.kitOnly).toEqual(
      expect.arrayContaining([
        '.github/workflows/kit.yml',
        '.github/workflows/plugin-ci.yml',
        '.github/workflows/plugin-matrix.yml',
      ])
    )
  })
})
