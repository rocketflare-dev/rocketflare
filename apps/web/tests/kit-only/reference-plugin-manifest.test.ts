/**
 * The vendored reference plugin's manifest is FRESH in the kit repository: its recorded `uses` is
 * what its source imports, and its `hashes` and `scaffold.hashes` are this checkout's rows.
 * Kit-only: it judges this checkout against the kit's own plugin ledger, which a copy, renamed and
 * without the kit's ledger, never matches. The functions it uses are tested over fixtures in
 * `packages/kit-tools/tests/config/surface.test.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  readPluginLedger,
  usesHashes,
  usesOf,
} from '@rocketflare/kit-tools/plugins/internal/surface'
import { describe, expect, it } from 'vitest'
import { scaffoldHashes } from '../../../../packages/kit-tools/src/plugins/plugin-sort.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

describe('the reference plugin manifest', () => {
  /**
   * The vendored reference plugin is the first manifest to carry hashes, and it stays FRESH: its
   * recorded `uses` is what its source imports and its `hashes` are this checkout's rows. Stale?
   * Run `pnpm kit:ledger`, then `pnpm plugin export example-feature --in-place`.
   */
  it('keeps the reference plugin manifest fresh: uses and hashes as this checkout derives them', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'apps/web/src/plugins/example-feature/plugin.json'), 'utf8')
    )
    const derived = usesOf(REPO_ROOT, 'example-feature')
    expect(manifest.uses).toEqual(derived)
    expect(manifest.hashes).toEqual(usesHashes(derived, readPluginLedger(REPO_ROOT)))
    expect(Object.keys(manifest.hashes).length).toBeGreaterThan(0)
  })

  /** Its `scaffold.hashes` too: each scaffold file as this checkout has it. Stale? `--in-place`. */
  it('keeps the reference plugin manifest fresh: the scaffold hashes', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'apps/web/src/plugins/example-feature/plugin.json'), 'utf8')
    )
    const files = [
      'apps/web/src/plugins/example-feature',
      'packages/shared/src/plugins/example-feature',
      'apps/cli/src/plugins/example-feature',
    ].flatMap(dir =>
      readdirSync(path.join(REPO_ROOT, dir), { recursive: true, withFileTypes: true })
        .filter(e => e.isFile())
        .map(e =>
          path.relative(REPO_ROOT, path.join(e.parentPath, e.name)).split(path.sep).join('/')
        )
    )
    const hashes = scaffoldHashes(manifest, files, f => readFileSync(path.join(REPO_ROOT, f)))
    expect(manifest.scaffold.hashes).toEqual(hashes)
    expect(Object.keys(hashes ?? {}).length).toBeGreaterThan(0)
  })
})
