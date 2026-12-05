/**
 * What `kit:upgrade --apply` does after the install: the scaffold files it wrote are formatted by
 * the Biome the install left (the release's, not the app's old one) and the lock records them as
 * formatted, so the next upgrade finds them untouched; and `drizzle-kit generate` runs with no
 * terminal, a question it would ask (or a run stopped as stuck) becoming an item, and every
 * statement of the migration it writes that is not plainly additive an item too. Local git only.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scaffoldHash } from '../../src/upgrade/release-manifest.mjs'
import { spawnRunner } from '../../src/upgrade/upgrade-run.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const HOME = 'apps/web/src/home.ts'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

/** A "newer Biome": double quotes where the old one wrote single. */
const reformat = (text: string) => text.replaceAll("'", '"')

describe("the scaffold the upgrade wrote, formatted by the release's Biome", () => {
  it('formats the written files after the install and records them in the lock as formatted', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/start'\n",
      'apps/web/src/fresh.ts': "export const fresh = 'Rocketflare'\n",
    })
    const asked: string[][] = []
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      formatWritten: files => {
        asked.push(files)
        for (const rel of files) {
          const abs = path.join(copy.root, rel)
          writeFileSync(abs, reformat(readFileSync(abs, 'utf8')))
        }
        return { status: 0 }
      },
    })
    expect(r.exitCode, r.out).toBe(0)
    // Only the text files it wrote, after the install.
    expect(asked).toEqual([['apps/web/src/fresh.ts', HOME]])
    expect(r.out.indexOf('pnpm install')).toBeLessThan(r.out.indexOf('biome check --write'))
    const lock = JSON.parse(copy.read('.rocketflare.lock.json'))
    for (const rel of [HOME, 'apps/web/src/fresh.ts']) {
      expect(copy.read(rel)).not.toContain("'")
      expect(lock.scaffold[rel]).toBe(scaffoldHash(rel, readFileSync(path.join(copy.root, rel))))
    }
    copy.commit('upgrade to 1.0.1')

    // The next release, planned with the app's formatter now the newer one: the file is untouched
    // and the kit's, so it is replaced, not reported as changed by the app.
    kit.release('1.0.2', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/'\n",
    })
    const next = upgrade(copy, ['--to', '1.0.2'], {
      format: files => new Map([...files].map(([rel, text]) => [rel, reformat(text)])),
    })
    expect(next.exitCode, next.out).toBe(0)
    expect(next.plan.scaffold.replaced.map((f: { path: string }) => f.path)).toEqual([HOME])
    expect(next.plan.scaffold.changedByApp).toEqual([])
    expect(next.plan.scaffold.ownSinceBirth).toEqual([])
  })

  it('a formatter that cannot run stops the run there, the files written and git the undo', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/s'\n",
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      formatWritten: () => ({ status: 1, error: 'node_modules/.bin/biome is not installed' }),
    })
    expect(r.exitCode).toBe(1)
    expect(r.out).toContain('Stopped: biome check --write failed')
    expect(r.commands).toEqual(['pnpm install --no-frozen-lockfile'])
  })
})

describe('drizzle-kit generate in --apply', () => {
  it('runs with no terminal: stdin closed, CI set', () => {
    const run = spawnRunner(process.cwd())
    const stdin = run(
      process.execPath,
      ['-e', "process.stdin.resume(); process.stdin.on('end', () => process.exit(3))"],
      { capture: true }
    )
    expect(stdin.status).toBe(3)
    const ci = run(process.execPath, ['-e', "console.log('ci=' + process.env.CI)"], {
      capture: true,
    })
    expect(ci.output).toContain('ci=1')
  })

  it('a question it stops on is an item, and the run goes on', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/s'\n",
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      respond: line =>
        line.includes('drizzle-kit')
          ? {
              status: 1,
              output: '? Is widgets table created or renamed from another table?\n',
            }
          : undefined,
    })
    expect(r.exitCode, r.out).toBe(0)
    expect(r.commands.at(-1)).toBe('node packages/kit-tools/bin/test-tiers.mjs --write')
    const item = r.plan.items.find((i: { kind: string }) => i.kind === 'migration-prompt')
    expect(item.question).toContain('created or renamed')
    const state = JSON.parse(
      readFileSync(path.join(copy.root, '.upgrade/1.0.1/state.json'), 'utf8')
    )
    expect(state.commands.find((c: { id: string }) => c.id === 'db-generate').status).toBe(
      'stopped to ask (an item)'
    )
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain('**not generated**')
  })

  it('a run stopped as stuck is an item too', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/s'\n",
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      respond: line => (line.includes('drizzle-kit') ? { status: 1, timedOut: true } : undefined),
    })
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.items.map((i: { kind: string }) => i.kind)).toContain('migration-prompt')
  })

  it('each destructive statement of the migration it writes is an item; an additive one is not', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/s'\n",
    })
    const migration = 'apps/web/migrations/0001_kit-1-0-1.sql'
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      respond: line => {
        if (!line.includes('drizzle-kit')) return undefined
        writeFileSync(
          path.join(copy.root, migration),
          'CREATE TABLE "widgets" ("id" integer);\n--> statement-breakpoint\nALTER TABLE "t" DROP COLUMN "size";\n'
        )
        return {
          status: 0,
          output: '[✓] Your SQL migration file ➜ migrations/0001_kit-1-0-1.sql\n',
        }
      },
    })
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.database.generated).toEqual([{ path: migration }])
    const flagged = r.plan.items.filter((i: { kind: string }) => i.kind === 'migration-destructive')
    expect(flagged).toEqual([
      expect.objectContaining({
        files: [migration],
        line: 3,
        what: 'ALTER TABLE',
        why: 'drops a column and its data',
      }),
    ])
    expect(r.out).toContain(`migration ${migration}:3: ALTER TABLE: drops a column and its data`)
    expect(r.out.split('\n').at(-1)).toMatch(/^\d+ items? left/)
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain('**destructive**')
  })
})
