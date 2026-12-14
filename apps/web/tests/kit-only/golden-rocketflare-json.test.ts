/**
 * The frozen `.rocketflare.json` example (`packages/kit-tools/tests/config/fixtures/golden/`) holds
 * exactly the kit's own file's keys: a key added to or dropped from the kit's file is a format
 * change, re-recorded with `GOLDEN_WRITE=1` and named in the freeze sheet. Kit-only: a copy's file
 * holds more (`replanted`, its own keys), and the package test checks what every checkout holds.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { pickKitLists } from '../../../../packages/kit-tools/src/repository/internal/kit-lists.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const read = (file: string) => JSON.parse(readFileSync(path.join(REPO_ROOT, file), 'utf8'))

describe('the frozen .rocketflare.json example', () => {
  it('holds exactly the kit file’s keys, with the kit’s lists (less the kit-only ones the rename drops)', () => {
    // 1.0.0 kept the kit's lists in the file; from 1.6.0 they are `packages/kit-tools/kit.json`.
    const kit = Object.keys({
      ...read('.rocketflare.json'),
      ...pickKitLists(read('packages/kit-tools/kit.json')),
    })
      .filter(k => k !== 'retiredSurfaces' && k !== '$retiredSurfaces')
      .sort()
    const example = Object.keys(
      read('packages/kit-tools/tests/config/fixtures/golden/rocketflare.json')
    ).sort()
    expect(example).toEqual(kit)
  })
})
