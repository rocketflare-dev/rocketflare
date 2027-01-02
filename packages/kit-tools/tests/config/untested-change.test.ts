/** Which pull requests CI gates without every test. A wrong yes lets a broken change look tested. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { selectTests } from '../../src/gate/gate-changed.mjs'
import {
  isDocument,
  isVersionBump,
  localChange,
  namesDocument,
  parseRawDiff,
  pluginContent,
  pullRequestChange,
} from '../../src/gate/untested-change.mjs'

describe('a document', () => {
  it.each([
    'README.md',
    'CHANGELOG.md',
    'docs/a/b.md',
    'decisions/x.md',
    'docs/design/html/a.html',
    'docs/kit-sdk/llms.txt',
  ])('%s is one', file => expect(isDocument(file)).toBe(true))
  it.each([
    'CLAUDE.md',
    'docs/CLAUDE.md',
    'KIT.md',
    '.claude/skills/x/SKILL.md',
    'docs/.hidden/x.md',
    'apps/web/src/prompts/system.md',
    'packages/kit-ai/README.md',
    'docs/build.mjs',
    'docs/guide.config.json',
    'site/index.html',
    'LICENSE',
  ])('%s is not', file => expect(isDocument(file)).toBe(false))
})

describe('a version bump', () => {
  const pkg = (o: object) => JSON.stringify({ name: 'a', version: '1.0.0', ...o })
  it('is the version and nothing beside it', () => {
    expect(isVersionBump('package.json', pkg({}), pkg({ version: '1.1.0' }))).toBe(true)
    expect(isVersionBump('apps/web/package.json', pkg({}), pkg({ version: '1.1.0' }))).toBe(true)
    const dep = pkg({ version: '1.1.0', dependencies: { zod: '^4' } })
    expect(isVersionBump('package.json', pkg({}), dep)).toBe(false)
    expect(isVersionBump('package.json', pkg({}), pkg({}))).toBe(false)
    expect(isVersionBump('package.json', pkg({}), pkg({ version: { a: 1 } }))).toBe(false)
    expect(isVersionBump('package.json', pkg({}), 'not json')).toBe(false)
    expect(isVersionBump('docs/package.json', pkg({}), pkg({ version: '1.1.0' }))).toBe(false)
  })

  it('is the kit and surface versions in the manifest, and no other key of theirs', () => {
    const manifest = (version: string, repo = 'r') =>
      JSON.stringify({ kit: { version, repo }, surfaces: [{ source: { version } }] })
    const file = '.rocketflare.json'
    expect(isVersionBump(file, manifest('1.0.0'), manifest('1.1.0'))).toBe(true)
    expect(isVersionBump(file, manifest('1.0.0'), manifest('1.1.0', 'other'))).toBe(false)
  })
})

describe('code that names a document', () => {
  const at = 'apps/web/src/ui/help.ts'
  const doc = 'docs/guide/start.md'
  it.each([
    ["import text from '../../../../docs/guide/start.md?raw'", 'an import'],
    ["const all = import.meta.glob('../../../../docs/guide/*.md', { query: '?raw' })", 'a glob'],
    ["const all = import.meta.glob('/docs/**/*.md')", 'a glob from the root'],
    [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the source under test
      'const one = await import(`../../../../docs/guide/${slug}.md`)',
      'a path with a part left open',
    ],
    ["const pages = { dir: 'docs/guide' }", 'its folder'],
    ["import fs from 'node:fs'\nfs.readdirSync(path.join(root, 'docs', 'guide'))", 'joined parts'],
    ["import fs from 'node:fs'\nfs.readFileSync(path.join(dir, 'start.md'))", 'its name'],
  ])('%s', code => expect(namesDocument(at, code, doc)).toBe(true))

  it.each([
    ['// the words are in docs/guide/start.md\nexport const a = 1', 'a comment'],
    ["const link = '/docs/guide'", 'a page address'],
    ["import { x } from './docs'", 'a module of the same name'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source under test
    ['const area = `${w * h}`', 'a multiplication'],
  ])('not: %s', code => expect(namesDocument(at, code, doc)).toBe(false))

  it('a toml names one in a value, not in a comment, whatever the line holds before it', () => {
    const names = (line: string) => namesDocument('apps/web/wrangler.toml', line, doc)
    expect(names('# see docs/guide/start.md')).toBe(false)
    expect(names('A = "x"   # one | two (docs/guide/start.md)')).toBe(false)
    expect(names(`A = "a # b" # docs/guide/start.md`)).toBe(false)
    expect(names('A = "docs/guide/start.md" # the help')).toBe(true)
    expect(names('A = "#" \nB = "docs/guide/start.md"')).toBe(true)
    expect(names(`A = 'it"s' \nB = "docs/guide/start.md"`)).toBe(true)
  })

  it('a package.json names one in what it runs or exports, not in what it says of its package', () => {
    const names = (json: object) =>
      namesDocument('packages/sdk/package.json', JSON.stringify(json), 'README.md')
    expect(names({ files: ['README.md'], homepage: 'https://x.test/packages/sdk/README.md' })).toBe(
      false
    )
    expect(names({ scripts: { build: 'cp ../../README.md dist' } })).toBe(true)
  })
})

it('reads a raw diff whole or not at all', () => {
  const line = ':100644 000000 aaa 000 D\0docs/a b.md\0'
  expect(parseRawDiff(line)).toEqual([
    { file: 'docs/a b.md', oldMode: '100644', newMode: '000000', status: 'D' },
  ])
  expect(parseRawDiff(line.slice(0, -4))).toBeNull()
  expect(parseRawDiff(':100644 100644 a b R100\0a\0')).toBeNull()
})

describe('the pull request CI checked out', () => {
  let root: string
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: root,
      encoding: 'utf8',
    }).trim()
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  const pkg = (version: string, rest = {}) => JSON.stringify({ name: 'app', version, ...rest })

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'rf-untested-'))
    git('init', '-q', '-b', 'main')
    write('package.json', pkg('1.0.0'))
    write('CHANGELOG.md', '# Changes\n')
    write('docs/plan.md', '# Plan\n')
    write('docs/shipped.md', '# Help\n')
    write(
      'apps/web/src/help.ts',
      "import help from '../../../docs/shipped.md?raw'\nexport { help }\n"
    )
    write('apps/web/src/tool.ts', 'export const tool = 1\n'.repeat(20))
    const content = ['docs/book', 'apps/web/src/host/book/book.json', 'apps/web/public/book']
    write('packages/plugin-book/plugin.json', JSON.stringify({ id: 'book', content }))
    write('packages/plugin-book/src/server.ts', "export const DIR = 'docs/book'\n")
    write('docs/book/start.md', '# Start\n')
    write('apps/web/src/host/book/book.json', '{}\n')
    write('apps/web/src/host/book/helper.ts', 'export const a = 1\n')
    git('add', '-A')
    git('commit', '-qm', 'base')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  beforeEach(() => {
    git('reset', '-q', '--hard')
    git('clean', '-qfd')
    git('checkout', '-q', '--detach', 'origin/main')
  })

  /** What GitHub checks out: the branch merged into its base. */
  const pullRequest = (change: () => void, env: Record<string, string> = {}) => {
    git('checkout', '-q', '--detach', 'origin/main')
    change()
    git('add', '-A')
    git('commit', '-qm', 'change')
    const branch = git('rev-parse', 'HEAD')
    git('checkout', '-q', '--detach', 'origin/main')
    git('merge', '-q', '--no-ff', '-m', 'merge', branch)
    return pullRequestChange(root, {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_BASE_REF: 'main',
      GITHUB_SHA: git('rev-parse', 'HEAD'),
      ...env,
    })
  }
  const edit = (file: string) => () => write(file, '# Edited\n')
  const why = (text: string) => ({ why: expect.stringContaining(text) })

  it('needs few tests for a document, a deleted one, and a release', () => {
    const base = git('rev-parse', 'origin/main')
    expect(pullRequest(edit('docs/plan.md'))).toEqual({ base, files: ['docs/plan.md'] })
    expect(pullRequest(() => rmSync(path.join(root, 'docs/plan.md')))).toEqual({
      base,
      files: ['docs/plan.md'],
    })
    const release = () => {
      write('package.json', pkg('1.1.0'))
      write('CHANGELOG.md', '# Changes\n\n## 1.1.0\n')
    }
    expect(pullRequest(release)).toEqual({ base, files: ['CHANGELOG.md', 'package.json'] })
  })

  it('needs every test for anything beside them', () => {
    const line = () => {
      edit('docs/plan.md')()
      write('apps/web/src/tool.ts', 'export const tool = 2\n')
    }
    expect(pullRequest(line)).toEqual(why('tool.ts is neither'))
    const dependency = () => write('package.json', pkg('1.1.0', { dependencies: { zod: '4' } }))
    expect(pullRequest(dependency)).toEqual(why('package.json is neither'))
    const renamed = () =>
      renameSync(path.join(root, 'apps/web/src/tool.ts'), path.join(root, 'docs/tool.md'))
    expect(pullRequest(renamed)).toEqual(why('tool.ts is neither'))
    expect(pullRequest(edit('docs/shipped.md'))).toEqual(why('help.ts names docs/shipped.md'))
    const gone = () => rmSync(path.join(root, 'docs/shipped.md'))
    expect(pullRequest(gone)).toEqual(why('help.ts names docs/shipped.md'))
  })

  it('says the same of a working tree: committed, changed and new files together', () => {
    const base = git('rev-parse', 'origin/main')
    const local = () => localChange(root, base)
    expect(local()).toEqual(why('nothing changed'))
    edit('docs/plan.md')()
    git('commit', '-qam', 'a document')
    edit('CHANGELOG.md')()
    edit('docs/new page.md')()
    expect(local()).toEqual({ base, files: ['CHANGELOG.md', 'docs/new page.md', 'docs/plan.md'] })

    write('apps/web/src/new.ts', 'export const a = 1\n')
    expect(local()).toEqual(why('new.ts is neither'))
    rmSync(path.join(root, 'apps/web/src/new.ts'))
    write('apps/web/src/tool.ts', 'export const tool = 2\n')
    expect(local()).toEqual(why('tool.ts is neither'))
    git('checkout', '-q', '--', 'apps/web/src/tool.ts')
    symlinkSync('plan.md', path.join(root, 'docs/link.md'))
    expect(local()).toEqual(why('docs/link.md is not a plain file'))
    rmSync(path.join(root, 'docs/link.md'))
    edit('docs/shipped.md')()
    expect(local()).toEqual(why('help.ts names docs/shipped.md'))
  })

  it('needs few tests for content a plugin declares, whatever code names it, and every one for its code', () => {
    const base = git('rev-parse', 'origin/main')
    const book = () => {
      edit('docs/book/start.md')()
      write('apps/web/src/host/book/book.json', '{"a":1}\n')
      write('apps/web/public/book/a.svg', '<svg/>\n')
    }
    expect(pullRequest(book)).toEqual({
      base,
      files: [
        'apps/web/public/book/a.svg',
        'apps/web/src/host/book/book.json',
        'docs/book/start.md',
      ],
    })
    const withCode = () => {
      book()
      write('apps/web/src/host/book/helper.ts', 'export const a = 2\n')
    }
    expect(pullRequest(withCode)).toEqual(why('helper.ts is neither'))
    const declares = () => {
      book()
      write(
        'packages/plugin-book/plugin.json',
        JSON.stringify({ id: 'book', content: ['docs/book'] })
      )
    }
    expect(pullRequest(declares)).toEqual(why('a.svg is neither'))
  })

  it('needs every test when the diff is not certain', () => {
    const doc = edit('docs/plan.md')
    expect(pullRequest(doc, { GITHUB_EVENT_NAME: 'push' })).toEqual(why('no pull request'))
    expect(pullRequest(doc, { GITHUB_BASE_REF: 'gone' })).toEqual(why('base branch'))
    expect(pullRequest(doc, { GITHUB_BASE_REF: '' })).toEqual(why('base branch'))
    expect(pullRequest(doc, { GITHUB_SHA: 'other' })).toEqual(why('not the pull request merged'))
    pullRequest(doc)
    write('docs/plan.md', 'uncommitted')
    const env = {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_BASE_REF: 'main',
      GITHUB_SHA: git('rev-parse', 'HEAD'),
    }
    expect(pullRequestChange(root, env)).toEqual(why('changes of its own'))
    git('checkout', '-q', '--', 'docs/plan.md')
    git('checkout', '-q', '--detach', 'HEAD^2')
    expect(pullRequestChange(root, { ...env, GITHUB_SHA: git('rev-parse', 'HEAD') })).toEqual(
      why('not the pull request merged')
    )
  })
})

it('runs the test that reads a deleted document', () => {
  const reader = { file: 'apps/web/tests/config/plan.test.ts', project: 'config' }
  const other = { file: 'apps/web/tests/api/a.test.ts', project: 'api' }
  const sources = {
    [reader.file]: '// @covers docs/plan.md\n',
    [other.file]: "import { a } from '@/a'\n",
  }
  const picked = selectTests({
    all: [reader, other],
    related: [],
    sources,
    changed: ['docs/plan.md'],
  })
  expect(picked).toEqual({ config: [reader.file] })
})

describe('content a plugin declares', () => {
  const of = (content: unknown, id = 'book') =>
    pluginContent(['packages/plugin-book/plugin.json', 'docs/x.md'], () =>
      JSON.stringify({ id, content })
    )

  it('is words, data and pictures below its paths', () => {
    const contentOf = of(['docs/book', 'apps/web/src/host/book'])
    expect(contentOf('docs/book/a/b.md')).toBe('book')
    expect(contentOf('apps/web/src/host/book/book.json')).toBe('book')
    for (const file of [
      'apps/web/src/host/book/code.ts',
      'apps/web/src/host/book/page.html',
      'docs/book/CLAUDE.md',
      'docs/book/.hidden/a.md',
      'docs/bookshop/a.md',
    ]) {
      expect(contentOf(file), file).toBeNull()
    }
  })

  it('is nothing when the manifest claims what is not its own', () => {
    for (const content of [
      ['docs'],
      ['docs/other'],
      ['docs/book/../../apps'],
      ['apps/web/src'],
      'docs/book',
      [1],
    ]) {
      expect(of(content)('docs/book/a.md'), JSON.stringify(content)).toBeNull()
    }
    expect(of(['docs/book'], '..')('docs/book/a.md')).toBeNull()
  })

  it("runs the plugin's tests in the app, and those that import it", () => {
    const file = 'apps/web/src/host/book/book.json'
    const own = { file: 'apps/web/src/plugins/book/tests/api/a.test.ts', project: 'api' }
    const words = { file: 'apps/web/tests/config/words.test.ts', project: 'config' }
    const other = { file: 'apps/web/tests/api/b.test.ts', project: 'api' }
    expect(
      selectTests({
        all: [own, words, other],
        related: [],
        sources: { [words.file]: "import book from '@/host/book/book.json'\n" },
        changed: [file],
        contentOf: of(['apps/web/src/host/book']),
      })
    ).toEqual({ api: [own.file], config: [words.file] })
  })
})
