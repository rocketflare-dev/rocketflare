// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * What `kit:upgrade --apply` does after the install: the scaffold files it wrote are formatted by
 * the Biome the install left (the release's, not the app's old one), and the next upgrade, rendering
 * the release with that Biome, finds them untouched; and `drizzle-kit generate` runs with no
 * terminal, a question it would ask (or a run stopped as stuck) becoming an item, and every
 * statement of the migration it writes that is not plainly additive an item too. Local git only.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COMMIT_OLDER_SNAPSHOTS } from '../../src/database/rolling-snapshot.mjs'
import { reviewStatements } from '../../src/upgrade/destructive-sql.mjs'
import { biomeOutcome, spawnRunner } from '../../src/upgrade/upgrade-run.mjs'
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
  it('formats the written files after the install; the next upgrade finds them untouched', () => {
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
    expect(r.out.indexOf('pnpm install')).toBeLessThan(r.out.indexOf('--format-written'))
    for (const rel of [HOME, 'apps/web/src/fresh.ts']) expect(copy.read(rel)).not.toContain("'")
    expect(copy.exists('.rocketflare.lock.json')).toBe(false)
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
    expect(r.out).toContain(
      `Stopped: node packages/kit-tools/bin/upgrade.mjs --format-written ${HOME} failed`
    )
    // The way to finish formats the written files alone: `biome check --write` with none named would
    // format every file of the app.
    expect(r.out).toMatch(
      new RegExp(
        `To finish, .*\\n  node \\S+ --format-written ${HOME.replaceAll('.', '\\.')}( && |$)`,
        'm'
      )
    )
    expect(r.commands).toEqual(['pnpm install --no-frozen-lockfile'])
    // Written as the release has it, not formatted.
    expect(copy.read(HOME)).toBe("export const title = 'Acme Desk'\nexport const home = '/s'\n")
    expect(r.plan.items.find((i: { kind: string }) => i.kind === 'format-failed')).toMatchObject({
      files: [HOME],
      command: `node packages/kit-tools/bin/upgrade.mjs --format-written ${HOME}`,
    })
  })

  it("reads Biome's JSON report: a lint finding passes, anything else that stopped it fails", () => {
    const report = (diagnostics: object[]) =>
      `${JSON.stringify({ summary: { errors: diagnostics.length }, diagnostics })}\n`
    expect(biomeOutcome({ status: 0, stdout: '', stderr: '' })).toEqual({ status: 0 })
    const lint = { severity: 'error', category: 'lint/suspicious/noDebugger', message: 'debugger' }
    expect(biomeOutcome({ status: 1, stdout: report([lint]), stderr: '' })).toEqual({ status: 0 })
    const parse = {
      severity: 'error',
      category: 'parse',
      message: 'expected )',
      location: { path: 'a.ts' },
    }
    expect(biomeOutcome({ status: 1, stdout: report([lint, parse]), stderr: '' })).toMatchObject({
      status: 1,
      error: 'biome: parse: expected ) (a.ts)',
    })
    // A broken biome.json: Biome prints its text diagnostics, no report.
    expect(
      biomeOutcome({
        status: 1,
        stdout: '',
        stderr: 'biome.json:2:1 parse\n  × Expected an array\nconfiguration\n',
      })
    ).toMatchObject({ status: 1, error: 'biome exited 1: biome.json:2:1 parse' })
    expect(biomeOutcome({ status: null, error: new Error('spawn EACCES') })).toMatchObject({
      status: 1,
      error: 'spawn EACCES',
    })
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

  it('a run past the time limit is stopped with every process it started', () => {
    // The child starts a grandchild that holds the output pipes and outlives it.
    const run = spawnRunner(process.cwd(), { timeoutMs: 500 })
    const started = Date.now()
    const r = run(
      process.execPath,
      [
        '-e',
        "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' }); setTimeout(() => {}, 60000)",
      ],
      { capture: true }
    )
    expect(r.timedOut).toBe(true)
    expect(Date.now() - started).toBeLessThan(15_000)
  })

  it('a command that exits leaving a child that holds its pipes does not keep the run waiting', () => {
    const run = spawnRunner(process.cwd(), { timeoutMs: 60_000 })
    const started = Date.now()
    const r = run(
      process.execPath,
      [
        '-e',
        "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' }).unref(); console.log('done')",
      ],
      { capture: true }
    )
    expect(r.status).toBe(0)
    expect(r.timedOut).toBe(false)
    expect(r.output).toContain('done')
    expect(Date.now() - started).toBeLessThan(15_000)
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

  it('keeps only the newest drizzle snapshot when it writes a migration, and says so', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/s'\n",
    })
    const at = (rel: string) => path.join(copy.root, 'apps/web/migrations', rel)
    const snapshot = (n: number) => `${'{ "same": true }\n'.repeat(50)}{ "n": ${n} }\n`
    mkdirSync(at('meta'), { recursive: true })
    writeFileSync(at('meta/0000_snapshot.json'), snapshot(0))
    writeFileSync(at('meta/0001_snapshot.json'), snapshot(1))
    copy.commit('two migrations')
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: copy.root, encoding: 'utf8' })
    // A CI runner has no git identity of its own.
    const identity = {
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    }
    const commitOlder = () =>
      execFileSync('sh', ['-c', COMMIT_OLDER_SNAPSHOTS], {
        cwd: copy.root,
        env: { ...process.env, ...identity },
      })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      respond: line => {
        if (!line.includes('drizzle-kit')) return undefined
        mkdirSync(at('meta'), { recursive: true })
        writeFileSync(at('meta/0002_snapshot.json'), snapshot(2))
        const entries = ['0000_a', '0001_b', '0002_kit-1-0-1'].map((tag, idx) => ({ idx, tag }))
        writeFileSync(at('meta/_journal.json'), JSON.stringify({ entries }))
        writeFileSync(at('0002_kit-1-0-1.sql'), 'CREATE TABLE "w" ("id" integer);\n')
        return { status: 0, output: '' }
      },
    })
    expect(r.exitCode, r.out).toBe(0)
    expect(readdirSync(at('meta')).sort()).toEqual(['0002_snapshot.json', '_journal.json'])
    expect(r.plan.database.snapshotsRemoved).toBe(2)
    const report = readFileSync(r.report?.md ?? '', 'utf8')
    expect(report).toContain('2 older drizzle snapshots')
    expect(report).toContain(COMMIT_OLDER_SNAPSHOTS)
    // One deleted, one shown as the new one's rename; the app's own index is as it was.
    const { total, snapshots, kit: kitPart, rest } = r.plan.reviewSize
    expect(snapshots).toEqual({ files: 2, added: 1, deleted: 52 })
    expect(rest.files).toBeGreaterThan(0)
    expect(total.files).toBe(snapshots.files + kitPart.files + rest.files)
    expect(git('diff', '--cached', '--name-only')).toBe('')

    commitOlder()
    expect(git('show', '--name-status', '--format=').trim()).toBe(
      'D\tapps/web/migrations/meta/0000_snapshot.json'
    )
    git('add', '-A')
    expect(git('diff', '--cached', '-M', '--name-status')).toMatch(
      /^R\d+\t.*0001_snapshot\.json\t.*0002_snapshot\.json$/m
    )
    // Nothing deleted and unstaged is left: run again, it commits nothing that is staged.
    commitOlder()
    expect(git('diff', '--cached', '--name-only')).toContain('0002_snapshot.json')
  })

  it('across several releases, a step that only asked for the generated migration is done; db:migrate is left', () => {
    const { kit, copy } = scene()
    const note = (version: string, previous: string, steps: string[]) =>
      `---\nversion: ${version}\nprevious: ${previous}\ndate: 2026-12-05\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: true\n---\n\n## What changed\n\nx\n\n## How to apply\n\n${steps.join('\n')}\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n- \`pnpm gate\` passes.\n`
    const always = (text: string) => `- ${text} <!-- applies: always -->`
    const MIGRATE = 'Run `pnpm db:migrate`: it applies the migration the upgrade generated.'
    kit.release('1.0.1', {
      'docs/upgrades/1.0.1.md': note('1.0.1', '1.0.0', [
        always('Run `pnpm db:generate` then `pnpm db:migrate`: the migration creates `widgets`.'),
      ]),
    })
    kit.release('1.0.2', {
      [HOME]: "export const title = 'Rocketflare'\nexport const home = '/s'\n",
      'docs/upgrades/1.0.2.md': note('1.0.2', '1.0.1', [
        always('Run `pnpm db:generate` then `pnpm db:migrate`: the migration creates `gadgets`.'),
        always(MIGRATE),
      ]),
    })
    const migration = 'apps/web/migrations/0001_kit-1-0-2.sql'
    const r = upgrade(copy, ['--to', '1.0.2', '--apply'], {
      respond: line => {
        if (!line.includes('drizzle-kit')) return undefined
        writeFileSync(
          path.join(copy.root, migration),
          'CREATE TABLE "widgets" ("id" integer);\n--> statement-breakpoint\nCREATE TABLE "gadgets" ("id" integer);\n'
        )
        return { status: 0, output: '' }
      },
    })
    expect(r.exitCode, r.out).toBe(0)
    const steps = r.plan.items
      .filter((i: { kind: string }) => i.kind === 'porting-note')
      .map((i: { step: string }) => i.step)
    expect(steps).toEqual([MIGRATE])
    expect(r.plan.porting).toMatchObject({ items: 1, done: 2 })
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain('the migration it generated')
  })

  it('an additive statement a person should read is a migration-review item', () => {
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
          'CREATE TABLE "widgets" ("id" integer);\n--> statement-breakpoint\nCREATE POLICY "open" ON "widgets" USING (true);\n'
        )
        return { status: 0, output: '' }
      },
    })
    expect(r.exitCode, r.out).toBe(0)
    const items = r.plan.items.filter((i: { kind: string }) => i.kind === 'migration-review')
    expect(items).toEqual([
      expect.objectContaining({ files: [migration], line: 3, what: 'CREATE POLICY' }),
    ])
    expect(items[0].why).toContain('every row')
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain('**to read**')
  })
})

describe('the statements of a migration to read (reviewStatements)', () => {
  const kinds = (sql: string) => reviewStatements(sql).map(f => f.kind)
  it.each([
    ['CREATE POLICY "p" ON "t" USING (true)', 'CREATE POLICY', 'every row'],
    ['CREATE POLICY "p" ON "t" FOR INSERT WITH CHECK (true)', 'CREATE POLICY', 'every row'],
    [
      'CREATE POLICY "p" ON "t" AS PERMISSIVE TO "app" USING ("tenant_id" = current_setting(\'app.tenant\')::uuid)',
      'CREATE POLICY',
      'permissive',
    ],
    ['CREATE POLICY "p" ON "t" AS RESTRICTIVE USING (false)', 'CREATE POLICY', 'restrictive'],
    ['CREATE RULE "r" AS ON INSERT TO "t" DO INSTEAD NOTHING', 'CREATE RULE', 'rewrites'],
    [
      'CREATE TRIGGER "g" AFTER INSERT ON "t" FOR EACH ROW EXECUTE FUNCTION f()',
      'CREATE TRIGGER',
      'runs code',
    ],
    [
      'CREATE CONSTRAINT TRIGGER "g" AFTER INSERT ON "t" FOR EACH ROW EXECUTE FUNCTION f()',
      'CREATE TRIGGER',
      'runs code',
    ],
    ['GRANT SELECT ON "t" TO "app"', 'GRANT', 'privilege'],
    ['INSERT INTO "t" ("id") VALUES (1)', 'INSERT', 'writes rows'],
    [
      'INSERT INTO "t" ("id") VALUES (1) ON CONFLICT ("id") DO UPDATE SET "n" = 2',
      'INSERT … ON CONFLICT DO UPDATE',
      'rewrites existing',
    ],
    [
      "DO $$ BEGIN PERFORM dblink_exec('dbname=x', 'DROP TABLE t'); END $$",
      'DO with a body',
      'built at run time',
    ],
    [
      "DO $$ BEGIN PERFORM dblink('dbname=x', 'SELECT 1'); END $$",
      'DO with a body',
      'built at run time',
    ],
  ])('%s', (sql, kind, why) => {
    const found = reviewStatements(`${sql};`)
    expect(found.map(f => f.kind)).toEqual([kind])
    expect(found[0]?.why).toContain(why)
  })

  it('INSERT … ON CONFLICT DO NOTHING only writes rows', () => {
    expect(kinds('INSERT INTO "t" VALUES (1) ON CONFLICT DO NOTHING;')).toEqual(['INSERT'])
  })

  it('a plain table, index or column is not to read; a destructive statement is listed elsewhere', () => {
    expect(
      kinds(
        'CREATE TABLE "t" ("id" integer);\nCREATE INDEX "i" ON "t" ("id");\nALTER TABLE "t" ADD COLUMN "n" text;\nUPDATE "t" SET "n" = 1;\nTRUNCATE "t";\nDELETE FROM "t";\nDO $$ BEGIN EXECUTE \'DROP TABLE t\'; END $$;'
      )
    ).toEqual([])
  })
})
