/**
 * The `with:` rule (`packages/kit-tools/src/database/kit-with.mjs`, proven on fixtures in
 * `packages/kit-tools/tests/config/kit-with.test.ts`) over THIS checkout's kit package files, ranked by the package
 * order in `scripts/lib/kit-packages.mjs`. Every relation a shell file declares (the app's
 * `relations.ts`, which spreads the packages' parts) is visible to no package.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  declaredRelations,
  withViolations,
} from '../../../../packages/kit-tools/src/database/kit-with.mjs'
import { analyse } from '../../../../scripts/lib/kit-boundaries.mjs'
import { KIT_PACKAGES } from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const CODE = /\.tsx?$/

describe('the with: rule over this checkout', () => {
  it('finds no with: in a kit package that names a relation its view cannot see', () => {
    const rankOf = new Map(KIT_PACKAGES.map((p, i) => [p.id, i]))
    const read = (file: string) => readFileSync(path.join(REPO_ROOT, file), 'utf8')
    const placed = analyse(REPO_ROOT).files.filter(f => CODE.test(f.file))
    const files = placed
      .filter(f => f.kind === 'package')
      .map(f => ({ file: f.file, text: read(f.file), rank: rankOf.get(f.group ?? '') ?? -1 }))
    expect(files.length).toBeGreaterThan(400)
    expect(files.every(f => f.rank >= 0)).toBe(true)
    const declarations = [
      ...files,
      ...placed
        .filter(f => f.kind !== 'package' && f.file.includes('/db/schema/'))
        .map(f => ({ file: f.file, text: read(f.file), rank: Number.POSITIVE_INFINITY })),
    ]
    expect(withViolations({ files, declarations })).toEqual([])
    // The rule has something to read: the packages' own relations() calls.
    const own = files.flatMap(f => declaredRelations(f.file, f.text))
    expect(own.length).toBeGreaterThan(20)
  })
})
