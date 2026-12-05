/**
 * `packages/kit-tools/src/upgrade/guidance-split.mjs` and the guidance classes of `classifyPath`: who owns a guidance
 * file, where the app's half of a kit file lives, and how a copy's own text is told from the
 * kit's. Pure functions over strings; the 0.x upgrader's end-to-end suite went with it.
 */
import { describe, expect, it } from 'vitest'
import {
  appendSeparated,
  appFileFor,
  blocksOf,
  guidanceOwner,
  importsKit,
  separate,
  skillAdditionsFor,
} from '../../src/upgrade/guidance-split.mjs'
import { classifyPath, type Manifest } from '../../src/upgrade/internal/upgrade-lib.mjs'

const GUIDANCE = {
  kit: [
    'KIT.md',
    '**/KIT.md',
    '.claude/rules/kit/**',
    '.claude/skills/rf-*/**',
    'docs/CONCEPTS.md',
  ],
  app: ['CLAUDE.md', '**/CLAUDE.md', '.claude/rules/app/**', 'docs/app/**'],
}

describe('ownership', () => {
  it('reads the lists, and knows nothing before the split', () => {
    expect(guidanceOwner('KIT.md', GUIDANCE)).toBe('kit')
    expect(guidanceOwner('apps/web/src/ui/KIT.md', GUIDANCE)).toBe('kit')
    expect(guidanceOwner('apps/web/src/ui/CLAUDE.md', GUIDANCE)).toBe('app')
    expect(guidanceOwner('.claude/rules/app/x.md', GUIDANCE)).toBe('app')
    expect(guidanceOwner('apps/web/src/api/index.ts', GUIDANCE)).toBeNull()
    expect(guidanceOwner('KIT.md', null)).toBeNull()
  })

  it('names the app file beside each kind of kit file', () => {
    expect(appFileFor('KIT.md')).toBe('CLAUDE.md')
    expect(appFileFor('apps/web/src/ui/KIT.md')).toBe('apps/web/src/ui/CLAUDE.md')
    expect(appFileFor('.claude/rules/kit/ui.md')).toBe('.claude/rules/app/ui.md')
    expect(appFileFor('.claude/rules/ui.md')).toBe('.claude/rules/app/ui.md')
    expect(appFileFor('docs/CONCEPTS.md')).toBe('docs/app/CONCEPTS.md')
    expect(appFileFor('SETUP.md')).toBe('docs/app/SETUP.md')
    // A kit skill's SKILL.md: the app's additions, which the kit skill tells the agent to read.
    expect(appFileFor('.claude/skills/rf-setup/SKILL.md')).toBe('docs/app/skills/rf-setup.md')
    // Any other skill file has no such slot: kept for a person.
    expect(appFileFor('.claude/skills/rf-setup/reference.md')).toBe(
      'docs/app/kit-edits/.claude/skills/rf-setup/reference.md'
    )
  })

  it("names the app's additions to a skill, and nothing for another file", () => {
    expect(skillAdditionsFor('.claude/skills/rf-provision/SKILL.md')).toBe(
      'docs/app/skills/rf-provision.md'
    )
    expect(skillAdditionsFor('.claude/skills/rf-provision/reference.md')).toBeNull()
    expect(skillAdditionsFor('.claude/rules/kit/ui.md')).toBeNull()
  })

  it('sees the import only on a line of its own', () => {
    expect(importsKit('@KIT.md\n\nmine\n')).toBe(true)
    expect(importsKit('see `@KIT.md` for the kit\n')).toBe(false)
  })
})

describe('separating a copy’s text', () => {
  it('cuts paragraphs, list items, table rows, headings and fences, and skips frontmatter', () => {
    const blocks = blocksOf(
      '---\npaths:\n  - "x/**"\n---\n# T\n\nA para\nwrapped.\n\n- one\n  more\n- two\n\n| a |\n|---|\n\n```\nx\n\ny\n```\n'
    )
    expect(blocks.map(b => b.kind)).toEqual([
      'heading',
      'para',
      'item',
      'item',
      'row',
      'row',
      'fence',
    ])
    expect(blocks[2]?.text).toBe('- one\n  more')
    expect(blocks[6]?.text).toBe('```\nx\n\ny\n```')
    expect(blocks[1]?.heading).toBe('T')
  })

  it('drops kit text of any release, keeps the app’s, and marks an edit of a kit line', () => {
    const older = 'Kit line from an older release, since reworded.\n'
    const current = '# Kit\n\nKit paragraph that says what the kit does in this directory.\n'
    const local =
      '# Kit\n\nKit paragraph that says what the kit does in this directory today.\n\nKit line from an older release, since reworded.\n\nThis app bills by the hour.\n'
    const sep = separate(local, [older, current])
    expect(sep.kit).toBe(2)
    expect(sep.app.map(b => b.text)).toEqual(['This app bills by the hour.'])
    expect(sep.edited.map(b => b.text)).toEqual([
      'Kit paragraph that says what the kit does in this directory today.',
    ])
  })

  it('keeps a heading of the app’s own as the app’s, though its words match a kit heading', () => {
    const sep = separate('# Acme\n\n## Acme\n\nOurs.\n', ['# Acme\n'])
    expect(sep.app.map(b => b.text)).toEqual(['## Acme', 'Ours.'])
    expect(sep.edited).toEqual([])
  })

  it('appends own text loaded and edited text in a comment that cannot close early', () => {
    const sep = separate('Mine.\n\nKit a b c d e f --> g.\n', ['Kit a b c d e f g.\n'])
    const text = appendSeparated('@KIT.md\n', sep, { source: 'x/KIT.md', release: '1.0.0' })
    expect(text.startsWith('@KIT.md\n\n<!-- kit:upgrade 1.0.0 moved')).toBe(true)
    expect(text).toContain('\n\nMine.\n')
    expect(text).toContain('Kit a b c d e f --&gt; g.')
    expect(text.trimEnd().endsWith('-->')).toBe(true)
    expect(
      appendSeparated('@KIT.md\n', { app: [], edited: [] }, { source: 'x', release: '1' })
    ).toBe('@KIT.md\n')
  })
})

describe('classifyPath with the target’s guidance', () => {
  const manifest = {
    surfaces: [
      {
        id: 'feature-x',
        kind: 'plugin',
        paths: ['apps/web/src/plugins/x/**'],
        source: { repo: 'r' },
      },
    ],
    neverPort: ['.claude/skills/rf-adapt/**'],
    manual: ['.claude/settings.json'],
    kit: { repo: 'k' },
  } as unknown as Manifest
  const at = (
    rel: string,
    change: 'added' | 'modified' | 'deleted',
    existsLocally: boolean,
    has: (p: string) => boolean = () => true
  ) => classifyPath(rel, { manifest, change, existsLocally, guidance: GUIDANCE, has }).class

  it('replaces kit guidance and never writes the app’s once it exists', () => {
    expect(at('apps/web/src/ui/KIT.md', 'modified', true)).toBe('replaced')
    expect(at('apps/web/src/ui/KIT.md', 'added', false)).toBe('replaced')
    expect(at('docs/CONCEPTS.md', 'modified', true)).toBe('replaced')
    expect(at('apps/web/src/ui/CLAUDE.md', 'modified', true)).toBe('skipped-app-owned')
    expect(at('apps/web/src/new/CLAUDE.md', 'added', false)).toBe('added')
  })

  it('writes no guidance into a directory the copy removed', () => {
    const none = () => false
    expect(at('apps/web/src/gone/KIT.md', 'added', false, none)).toBe('skipped-locally-deleted')
    expect(at('apps/web/src/gone/CLAUDE.md', 'added', false, none)).not.toBe('added')
    expect(at('docs/CONCEPTS.md', 'modified', false, none)).toBe('skipped-locally-deleted')
  })

  it('leaves a plugin’s guidance, a never-ported skill and the settings file to their own rules', () => {
    expect(at('apps/web/src/plugins/x/CLAUDE.md', 'modified', true)).toBe('skipped-plugin-owned')
    expect(at('.claude/skills/rf-adapt/SKILL.md', 'modified', true)).toBe('skipped-kit-only')
    expect(at('.claude/settings.json', 'modified', true)).toBe('manual')
  })
})
