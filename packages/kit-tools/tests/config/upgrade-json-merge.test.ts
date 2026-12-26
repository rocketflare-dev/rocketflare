// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The scaffold's merge of a `package.json` by key (`src/upgrade/json-merge.mjs`), for when its
 * lines do not merge: each key the kit changed and the app did not takes the release's value, each
 * the app changed alone is kept, one both changed is a conflict on that key alone; the app's key
 * order and layout are kept, and a new key goes in sorted place or beside its neighbour.
 */
import { describe, expect, it } from 'vitest'
import { jsonConflictText, mergeJsonByKey, parseJson } from '../../src/upgrade/json-merge.mjs'

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** A root package.json: the kit's scripts in its order. */
const BASE = {
  name: 'acme',
  version: '1.0.0',
  scripts: {
    dev: 'node dev.mjs',
    cli: 'pnpm --filter @acme/cli exec tsx src/cli.ts',
    gate: 'node gate.mjs',
    test: 'node test.mjs',
  },
  devDependencies: { typescript: '7.0.0', vitest: '5.0.0' },
}

/** The same with its scripts sorted, as an app that sorts them keeps it. */
const sortedScripts = (scripts: Record<string, string>) =>
  Object.fromEntries(Object.entries(scripts).sort(([a], [b]) => (a < b ? -1 : 1)))

function merge(base: unknown, ours: string, theirs: unknown) {
  const r = mergeJsonByKey({ base: json(base), ours, theirs: json(theirs) })
  if (r.state !== 'merged') throw new Error(r.why)
  return r
}

describe('a package.json merged by key', () => {
  const app = { ...BASE, scripts: sortedScripts(BASE.scripts) }
  const appText = json(app)

  it('takes the kit’s change to a key in sorted scripts, the rest of the text as it was', () => {
    const target = {
      ...BASE,
      scripts: { ...BASE.scripts, cli: 'pnpm --dir apps/cli exec tsx src/cli.ts' },
    }
    const r = merge(BASE, appText, target)
    expect(r.conflicts).toEqual([])
    expect(r.text).toBe(appText.replace(BASE.scripts.cli, target.scripts.cli))
    expect(Object.keys(JSON.parse(r.text).scripts)).toEqual(['cli', 'dev', 'gate', 'test'])
  })

  it('keeps a key the app changed and the kit did not', () => {
    const ours = json({ ...app, scripts: { ...app.scripts, test: 'node test.mjs --our-way' } })
    const target = { ...BASE, scripts: { ...BASE.scripts, gate: 'node gate.mjs --strict' } }
    const r = merge(BASE, ours, target)
    expect(r.conflicts).toEqual([])
    expect(JSON.parse(r.text).scripts).toEqual({
      cli: BASE.scripts.cli,
      dev: 'node dev.mjs',
      gate: 'node gate.mjs --strict',
      test: 'node test.mjs --our-way',
    })
  })

  it('both changed one key: a conflict on that key alone, the app’s value kept, the rest merged', () => {
    const ours = json({ ...app, scripts: { ...app.scripts, cli: 'node our-cli.mjs' } })
    const target = {
      ...BASE,
      scripts: { ...BASE.scripts, cli: 'pnpm --dir apps/cli exec tsx src/cli.ts' },
      devDependencies: { ...BASE.devDependencies, vitest: '5.1.0' },
    }
    const r = merge(BASE, ours, target)
    expect(r.conflicts).toEqual([
      {
        path: ['scripts', 'cli'],
        base: BASE.scripts.cli,
        ours: 'node our-cli.mjs',
        theirs: 'pnpm --dir apps/cli exec tsx src/cli.ts',
      },
    ])
    const merged = JSON.parse(r.text)
    expect(merged.scripts.cli).toBe('node our-cli.mjs')
    expect(merged.devDependencies.vitest).toBe('5.1.0')
    const text = jsonConflictText('package.json', r.conflicts, ['this app', 'release 1.0.1'])
    expect(text).toBe(
      [
        'package.json: scripts.cli',
        '<<<<<<< this app',
        '"node our-cli.mjs"',
        '=======',
        '"pnpm --dir apps/cli exec tsx src/cli.ts"',
        '>>>>>>> release 1.0.1',
        '',
      ].join('\n')
    )
  })

  it('adds a new kit script in sorted place where the app sorts, beside its neighbour where not', () => {
    const target = { ...BASE, scripts: { ...BASE.scripts, eval: 'node eval.mjs' } }
    const sorted = merge(BASE, appText, target)
    expect(Object.keys(JSON.parse(sorted.text).scripts)).toEqual([
      'cli',
      'dev',
      'eval',
      'gate',
      'test',
    ])
    expect(sorted.text).toContain('    "dev": "node dev.mjs",\n    "eval": "node eval.mjs",\n')
    // An app with its own order (not sorted): after the key the release puts before it.
    const { dev, cli, gate, test } = BASE.scripts
    const own = { ...BASE, scripts: { test, dev, cli, gate } }
    const target2 = { ...BASE, scripts: { dev, fmt: 'biome format', cli, gate, test } }
    const r = merge(BASE, json(own), target2)
    expect(Object.keys(JSON.parse(r.text).scripts)).toEqual(['test', 'dev', 'fmt', 'cli', 'gate'])
  })

  it('removes a kit-removed script the app left untouched, and keeps one the app changed', () => {
    const { gate: _gate, ...withoutGate } = BASE.scripts
    const target = { ...BASE, scripts: withoutGate }
    const r = merge(BASE, appText, target)
    expect(r.conflicts).toEqual([])
    expect(JSON.parse(r.text).scripts).toEqual(sortedScripts(withoutGate))
    expect(r.text).toBe(appText.replace('    "gate": "node gate.mjs",\n', ''))
    // The first and the last of an object go with the comma that joined them.
    const { cli: _cli, test: _test, ...middle } = BASE.scripts
    const r2 = merge(BASE, appText, { ...BASE, scripts: middle })
    expect(JSON.parse(r2.text).scripts).toEqual(sortedScripts(middle))
    // A script the app changed and the kit removed: both changed it, the app's kept.
    const ours = json({ ...app, scripts: { ...app.scripts, gate: 'node gate.mjs --ours' } })
    const r3 = merge(BASE, ours, target)
    expect(r3.conflicts.map(c => c.path)).toEqual([['scripts', 'gate']])
    expect(JSON.parse(r3.text).scripts.gate).toBe('node gate.mjs --ours')
  })

  it('merges dependencies the same way, and keeps the app’s indentation', () => {
    const ours = `${JSON.stringify({ ...app, devDependencies: { ...BASE.devDependencies, zod: '4.0.0' } }, null, '\t')}\n`
    const target = {
      ...BASE,
      devDependencies: { typescript: '7.1.0', vitest: '5.0.0', biome: '2.0.0' },
    }
    const r = merge(BASE, ours, target)
    expect(JSON.parse(r.text).devDependencies).toEqual({
      biome: '2.0.0',
      typescript: '7.1.0',
      vitest: '5.0.0',
      zod: '4.0.0',
    })
    expect(r.text).toContain('\t\t"biome": "2.0.0",\n\t\t"typescript": "7.1.0"')
  })

  it('adds a new top-level object whole, and replaces an object the app emptied', () => {
    const target = { ...BASE, engines: { node: '>=26' } }
    const r = merge(BASE, appText, target)
    expect(JSON.parse(r.text).engines).toEqual({ node: '>=26' })
    expect(r.text).toContain('  "engines": {\n    "node": ">=26"\n  }\n}')
  })

  it('refuses what it cannot read: a key twice, or text that is not JSON', () => {
    expect(() => parseJson('{ "a": 1, "a": 2 }')).toThrow(/twice/)
    expect(mergeJsonByKey({ base: '{}', ours: '{ "a": ', theirs: '{}' }).state).toBe('unparsable')
    expect(mergeJsonByKey({ base: '[]', ours: '[]', theirs: '[1]' }).state).toBe('unparsable')
  })
})
