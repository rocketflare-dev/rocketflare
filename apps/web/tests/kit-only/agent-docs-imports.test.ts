/**
 * `/rf-agent-docs`'s check (`.claude/skills/rf-agent-docs/check.mjs`) over the guidance split: a
 * `CLAUDE.md` beside a `KIT.md` must import it on line 1, an `@path` import must resolve, and in a
 * copy a reference in a KIT-owned file to something the copy removed is a warning, not a failure
 * (the copy cannot fix kit text; an upgrade replaces it whole). Run against a throwaway git
 * repository holding only the files each case needs and the checker.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const CHECK = '.claude/skills/rf-agent-docs/check.mjs'
const sandboxes: string[] = []
afterEach(() => {
  for (const dir of sandboxes.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function check(files: Record<string, string>): { fails: string[]; warns: string[] } {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-agent-docs-imports-'))
  sandboxes.push(root)
  mkdirSync(path.join(root, path.dirname(CHECK)), { recursive: true })
  cpSync(path.join(REPO, CHECK), path.join(root, CHECK))
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.join(root, path.dirname(rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  execFileSync('git', ['init', '-q'], { cwd: root })
  const r = spawnSync(process.execPath, [CHECK], { cwd: root, encoding: 'utf8' })
  const lines = `${r.stdout}`.split('\n')
  return {
    fails: lines.filter(l => l.startsWith('✖ ') && !l.startsWith('✖ agent docs:')),
    warns: lines.filter(l => l.startsWith('! ')),
  }
}

const STUB = '@KIT.md\n\n<!-- the app’s -->\n'
const GUIDANCE = { kit: ['KIT.md', '**/KIT.md'], app: ['CLAUDE.md', '**/CLAUDE.md', 'docs/app/**'] }

describe('rf-agent-docs and the guidance split', () => {
  it('passes a CLAUDE.md that imports the KIT.md beside it', () => {
    const r = check({
      'CLAUDE.md': STUB,
      'KIT.md': '# Kit\n',
      'src/CLAUDE.md': STUB,
      'src/KIT.md': '# Src\n',
    })
    expect(r.fails).toEqual([])
  })

  it('fails a CLAUDE.md beside a KIT.md that does not import it on line 1', () => {
    const r = check({
      'CLAUDE.md': STUB,
      'KIT.md': '# Kit\n',
      'src/CLAUDE.md': '# Mine\n',
      'src/KIT.md': '# Src\n',
    })
    expect(r.fails).toHaveLength(1)
    expect(r.fails[0]).toContain('src/CLAUDE.md:1')
    expect(r.fails[0]).toContain('first line is not `@KIT.md`')
  })

  it('fails an import whose file does not exist, and ignores one in a code span', () => {
    const r = check({
      'CLAUDE.md': '@KIT.md\n\nSee `@nowhere.md` and @gone.md.\n',
      'KIT.md': '# Kit\n',
    })
    expect(r.fails).toHaveLength(1)
    expect(r.fails[0]).toContain('imports `@gone.md`')
  })

  it('accepts a named but not yet written app path', () => {
    const r = check({
      'CLAUDE.md': STUB,
      'KIT.md': 'Record your own in `docs/app/CONCEPTS.md`.\n',
      '.rocketflare.json': JSON.stringify({ app: null, guidance: GUIDANCE }),
    })
    expect(r.warns.filter(w => w.includes('docs/app'))).toEqual([])
  })

  it('in a copy, warns instead of failing on a stale reference in kit text only', () => {
    const files = {
      'CLAUDE.md': `${STUB}\nSee [gone](docs/gone.md).\n`,
      'KIT.md': 'See [removed](docs/removed.md) and run `pnpm no-such-script`.\n',
    }
    const copy = check({
      ...files,
      '.rocketflare.json': JSON.stringify({ app: { slug: 'acme' }, guidance: GUIDANCE }),
    })
    expect(copy.fails).toHaveLength(1)
    expect(copy.fails[0]).toContain('CLAUDE.md')
    expect(copy.warns.filter(w => w.includes('kit text'))).toHaveLength(2)
    const kit = check({
      ...files,
      '.rocketflare.json': JSON.stringify({ app: null, guidance: GUIDANCE }),
    })
    expect(kit.fails).toHaveLength(3)
  })
})
