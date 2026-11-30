/**
 * `scripts/upgrade-drift.mjs` — sorting a mid-upgrade copy's rejected files into rename drift and
 * real edits, for the hop to 0.44.1 that a copy's own old upgrader runs unformatted.
 *
 * The end-to-end case builds a two-release fixture kit and a fixture copy renamed to a SHORTER
 * name, so the copy's Biome re-sorts an import the kit had in order: the exact drift that made an
 * untouched file reject. It runs the real Biome from this checkout.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  classify,
  copyFormatter,
  defaultFrom,
  main,
  parseArgs,
  rejectedPaths,
} from '../../../../scripts/upgrade-drift.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const dirs: string[] = []
const tempDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'upgrade-drift-test-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
const write = (root: string, rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}
const initRepo = (root: string) => {
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.email', 'test@example.test')
  git(root, 'config', 'user.name', 'test')
  git(root, 'config', 'commit.gpgsign', 'false')
  git(root, 'config', 'tag.gpgsign', 'false')
  git(root, 'config', 'tag.forceSignAnnotated', 'false')
}
const commit = (root: string, message: string) => {
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', message)
}

describe('classify', () => {
  it('names drift, an edit and the two missing sides', () => {
    expect(classify({ ours: 'a\n', base: 'a\n' })).toBe('drift')
    expect(classify({ ours: 'a\n', base: 'b\n' })).toBe('edited')
    expect(classify({ ours: 'a\n', base: null })).toBe('no-base')
    expect(classify({ ours: null, base: 'a\n' })).toBe('no-ours')
  })
})

describe('defaultFrom', () => {
  it('prefers the recorded commit, falls back to the version, and a null commit is no commit', () => {
    expect(defaultFrom({ kit: { commit: 'abc', version: '0.36.1' } })).toBe('abc')
    expect(defaultFrom({ kit: { commit: null, version: '0.36.1' } })).toBe('0.36.1')
    expect(defaultFrom({})).toBeNull()
  })
})

describe('parseArgs', () => {
  it('reads the copy, the refs, the switches and trailing paths', () => {
    const a = parseArgs(['../copy', '--to', '0.44.1', '--from', '0.36.1', '--take', 'a.ts', 'b.ts'])
    expect(a).toMatchObject({ copy: '../copy', to: '0.44.1', from: '0.36.1', take: true })
    expect(a.paths).toEqual(['a.ts', 'b.ts'])
  })

  it('refuses an option without its value and an unknown option', () => {
    expect(() => parseArgs(['copy', '--to'])).toThrow(/--to needs a value/)
    expect(() => parseArgs(['copy', '--force'])).toThrow(/unknown option/)
  })
})

describe('copyFormatter', () => {
  // A fake Biome: refuses any run without --config-path (the copy's new, unreadable config) when
  // `refuseCopy`, and every run when `refuseAll`; otherwise upper-cases the input.
  const fakeBiome =
    ({ refuseCopy = false, refuseAll = false } = {}) =>
    (_root: string, args: string[], options: object) => {
      const withConfig = args.some(a => a.startsWith('--config-path='))
      if (refuseAll || (refuseCopy && !withConfig)) return { status: 1, stdout: '' }
      return { status: 0, stdout: String((options as { input: string }).input).toUpperCase() }
    }

  it("formats with the copy's own config when its Biome accepts it", () => {
    const f = copyFormatter('/copy', { oursConfig: '{}', run: fakeBiome() })
    if (f.error !== undefined) throw new Error(f.error)
    expect(f.via).toBe('copy')
    expect(f.format('a.ts', 'x\n')).toBe('X\n')
    expect(f.format('notes.md', 'x\n')).toBe('x\n')
    f.cleanup()
  })

  it('falls back to the config at --ours when the installed Biome refuses the new one', () => {
    const f = copyFormatter('/copy', { oursConfig: '{}', run: fakeBiome({ refuseCopy: true }) })
    if (f.error !== undefined) throw new Error(f.error)
    expect(f.via).toBe('ours')
    expect(f.format('a.ts', 'x\n')).toBe('X\n')
    f.cleanup()
  })

  it('refuses outright rather than call every file edited', () => {
    expect(
      copyFormatter('/copy', { oursConfig: '{}', run: fakeBiome({ refuseAll: true }) })
    ).toEqual({
      error: expect.stringMatching(/refuses both/),
    })
    expect(
      copyFormatter('/copy', { oursConfig: null, run: fakeBiome({ refuseCopy: true }) })
    ).toEqual({
      error: expect.stringMatching(/no(ne)? to fall back/),
    })
  })
})

describe('rejectedPaths', () => {
  it('lists every *.rej as the file it rejected, skipping node_modules and the upgrade cache', () => {
    const root = tempDir()
    write(root, 'apps/web/src/a.ts.rej', '')
    write(root, 'b.json.rej', '')
    write(root, 'node_modules/x/c.ts.rej', '')
    write(root, '.upgrade/work/d.ts.rej', '')
    expect(rejectedPaths(root)).toEqual(['apps/web/src/a.ts', 'b.json'])
  })
})

describe('main — refusals', () => {
  it('needs a copy and --to, and a directory that is a copy', () => {
    const err: string[] = []
    expect(main([], { out: () => {}, err: l => err.push(l) })).toBe(1)
    const notCopy = tempDir()
    expect(main([notCopy, '--to', 'HEAD'], { out: () => {}, err: l => err.push(l) })).toBe(1)
    expect(err.join('\n')).toMatch(/no .rocketflare.json/)
  })
})

describe('main — end to end on a fixture kit and copy', () => {
  const hasBiome = existsSync(path.join(REPO_ROOT, 'node_modules', '.bin', 'biome'))

  /**
   * kit v1 → v2 of two files; a copy renamed `rocketflare` → `ab`, whose `@ab/shared` now sorts
   * BEFORE `@heroicons/react` (it sorted after as `@rocketflare/shared`). `page.tsx` is untouched
   * by the copy; `config.ts` carries a real local edit.
   */
  function fixture() {
    const kit = tempDir()
    initRepo(kit)
    write(kit, 'biome.json', readFileSync(path.join(REPO_ROOT, 'biome.json'), 'utf8'))
    const page = (extra: string) =>
      `import { CheckIcon } from '@heroicons/react/24/outline'\nimport { thing } from '@rocketflare/shared/thing'\n\nexport const page = [CheckIcon, thing${extra}]\n`
    write(kit, 'apps/web/src/page.tsx', page(''))
    write(
      kit,
      'apps/web/src/config.ts',
      "export const mode = 'multi'\nexport const region = 'eu'\nexport const retries = 3\n"
    )
    commit(kit, 'v1')
    git(kit, 'tag', '-a', '1.0.0', '-m', '1.0.0')
    write(kit, 'apps/web/src/page.tsx', page(', 2'))
    write(
      kit,
      'apps/web/src/config.ts',
      "export const mode = 'multi'\nexport const region = 'eu'\nexport const retries = 3\nexport const added = true\n"
    )
    commit(kit, 'v2')
    git(kit, 'tag', '-a', '2.0.0', '-m', '2.0.0')

    const copy = tempDir()
    initRepo(copy)
    write(copy, 'biome.json', readFileSync(path.join(REPO_ROOT, 'biome.json'), 'utf8'))
    write(
      copy,
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '1.0.0', commit: null },
        app: { slug: 'ab', display: 'AB' },
      })
    )
    // The copy as the rename left it: translated, then formatted (the import re-sorted).
    write(
      copy,
      'apps/web/src/page.tsx',
      `import { thing } from '@ab/shared/thing'\nimport { CheckIcon } from '@heroicons/react/24/outline'\n\nexport const page = [CheckIcon, thing]\n`
    )
    write(
      copy,
      'apps/web/src/config.ts',
      "export const mode = 'single'\nexport const region = 'eu'\nexport const retries = 3\n"
    )
    commit(copy, 'renamed copy')
    mkdirSync(path.join(copy, 'node_modules', '.bin'), { recursive: true })
    // A wrapper, not a symlink: pnpm's `.bin` shim resolves its paths from `$0`.
    const shim = path.join(copy, 'node_modules', '.bin', 'biome')
    writeFileSync(
      shim,
      `#!/bin/sh\nexec "${path.join(REPO_ROOT, 'node_modules', '.bin', 'biome')}" "$@"\n`
    )
    chmodSync(shim, 0o755)
    // What an old upgrader leaves: a reject beside each file.
    write(copy, 'apps/web/src/page.tsx.rej', 'rejected hunk\n')
    write(copy, 'apps/web/src/config.ts.rej', 'rejected hunk\n')
    return { kit, copy }
  }

  it.skipIf(!hasBiome)('calls import-order drift drift and a real edit edited', () => {
    const { kit, copy } = fixture()
    const out: string[] = []
    const code = main([copy, '--to', '2.0.0', '--kit-git', kit], { out: l => out.push(l) })
    expect(code).toBe(2)
    expect(out.join('\n')).toMatch(/drift +apps\/web\/src\/page\.tsx/)
    expect(out.join('\n')).toMatch(/edited +apps\/web\/src\/config\.ts/)
  })

  it.skipIf(!hasBiome)(
    '--take writes the kit file translated and formatted; --merge keeps the edit',
    () => {
      const { kit, copy } = fixture()
      const quiet = { out: () => {} }
      expect(main([copy, '--to', '2.0.0', '--kit-git', kit, '--take', '--merge'], quiet)).toBe(0)
      const page = readFileSync(path.join(copy, 'apps/web/src/page.tsx'), 'utf8')
      expect(page).toBe(
        `import { thing } from '@ab/shared/thing'\nimport { CheckIcon } from '@heroicons/react/24/outline'\n\nexport const page = [CheckIcon, thing, 2]\n`
      )
      const config = readFileSync(path.join(copy, 'apps/web/src/config.ts'), 'utf8')
      expect(config).toBe(
        "export const mode = 'single'\nexport const region = 'eu'\nexport const retries = 3\nexport const added = true\n"
      )
      expect(rejectedPaths(copy)).toEqual([])
    }
  )
})
