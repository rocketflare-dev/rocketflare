// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's mechanical carries, one seam at a time, on small inputs: each a pure function of
 * the app's 0.x text, the kit's at the pin and 1.0's, returning the 1.0 text and what it could not
 * carry. Nothing here reads the live tree.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { carryAssembly } from '../../../../scripts/replant/carry-assembly.mjs'
import {
  seam as brandSeam,
  brandVars,
  carryBrand,
  NEUTRAL_MARK_COMMENT,
  NEW,
  OLD,
} from '../../../../scripts/replant/carry-brand.mjs'
import {
  carryPackageJson,
  seam as configSeam,
  onlySchemaChanged,
} from '../../../../scripts/replant/carry-config.mjs'
import {
  COMPOSE_TEST,
  carryTestPorts,
  EXAMPLE as DEV_VARS_EXAMPLE,
  seam as devVarsSeam,
  ENV_TEST,
} from '../../../../scripts/replant/carry-dev-vars.mjs'
import { carryHooks } from '../../../../scripts/replant/carry-hooks.mjs'
import { mergeKeyed, themePrefixOf, threeWay } from '../../../../scripts/replant/carry-lib.mjs'
import { rewriteMigrations } from '../../../../scripts/replant/carry-migrations-folder.mjs'
import { CLI_PACKAGE, CLI_TS, carryNames } from '../../../../scripts/replant/carry-names.mjs'
import { carryProvenance, tierWrites } from '../../../../scripts/replant/carry-provenance.mjs'
import { seam as releaseSeam } from '../../../../scripts/replant/carry-release.mjs'
import {
  carryTheme,
  carryThemeToggle,
  carryWhole,
  fallbackFloors,
  INDEX_CSS,
  KIT_CSS,
  THEME_CSS,
  TOKENS,
} from '../../../../scripts/replant/carry-theme.mjs'
import { carryToml } from '../../../../scripts/replant/carry-tomls.mjs'

describe('tomls', () => {
  const base =
    '[vars]\nAPP_ENV = "production"\nLOG_LEVEL = "info"\n\n[[kv_namespaces]]\nbinding = "RATE"\nid = "kit"\n'
  const theirs =
    '[vars]\nAPP_ENV = "production"\nLOG_LEVEL = "info"\nNO_INDEX = "false"   # new in 1.0\n\n[[kv_namespaces]]\nbinding = "RATE"\nid = "kit"\n'

  it('puts the app’s values and bindings on 1.0’s shape, 1.0’s new keys kept', () => {
    const ours = `${base.replace('id = "kit"', 'id = "app-kv"').replace('LOG_LEVEL = "info"', 'LOG_LEVEL = "debug"\nACME = "1"')}\n[[r2_buckets]]\nbinding = "ARCHIVE"\nbucket_name = "acme"\n`
    const r = carryToml({ base, ours, theirs })
    expect(r.problem).toBeNull()
    expect(r.text).toContain('LOG_LEVEL = "debug"')
    expect(r.text).toContain('ACME = "1"')
    expect(r.text).toContain('NO_INDEX = "false"   # new in 1.0')
    expect(r.text).toContain('id = "app-kv"')
    expect(r.text).toContain('binding = "ARCHIVE"')
    expect(r.report.fresh).toEqual(['[vars] NO_INDEX'])
    expect(r.report.conflicts).toEqual([])
  })

  it('lists a key both sides changed, the app’s value kept', () => {
    const ours = base.replace('"info"', '"warn"')
    const r = carryToml({ base, ours, theirs: theirs.replace('"info"', '"error"') })
    expect(r.report.conflicts).toHaveLength(1)
    expect(r.report.conflicts[0]).toMatchObject({ name: '[vars] LOG_LEVEL', kept: 'ours' })
    expect(r.text).toContain('LOG_LEVEL = "warn"')
  })

  it('leaves behind the pin’s trailing comment that an appended table would otherwise take', () => {
    const pin = `${base}\n# ---- the kit's later phases\n`
    const ours = `${pin}\n# The app's exports.\n[[r2_buckets]]\nbinding = "EXPORTS"\n`
    const r = carryToml({ base: pin, ours, theirs })
    expect(r.text.endsWith('\n# The app\'s exports.\n[[r2_buckets]]\nbinding = "EXPORTS"\n')).toBe(
      true
    )
    expect(r.text).not.toContain('later phases')
  })

  it("keeps every one of the app's [vars] values, even one left at the pin's that 1.0 changed", () => {
    const vars = (t: string, add: string) =>
      t.replace('LOG_LEVEL = "info"\n', `LOG_LEVEL = "info"\n${add}`)
    const pin = vars(base, 'APP_TAGLINE = "Ship it"\nLOGIN_PANEL_ART = "rocket"\n')
    // The app kept the kit's tagline of its day and dropped the login art; 1.0 changed both.
    const ours = vars(base, 'APP_TAGLINE = "Ship it"\n')
    const later = vars(theirs, 'APP_TAGLINE = "Build what matters"\nLOGIN_PANEL_ART = "type"\n')
    const r = carryToml({ base: pin, ours, theirs: later })
    expect(r.text).toContain('APP_TAGLINE = "Ship it"')
    expect(r.text).not.toContain('Build what matters')
    expect(r.text).not.toContain('LOGIN_PANEL_ART')
    expect(r.report.held).toEqual(['[vars] APP_TAGLINE'])
    expect(r.report.conflicts).toEqual([
      {
        name: '[vars] LOGIN_PANEL_ART',
        base: '"rocket"',
        ours: null,
        theirs: '"type"',
        kept: 'ours',
      },
    ])
    // Outside [vars], an entry the app left alone takes 1.0's value (a three-way merge).
    const kv = carryToml({ base, ours: base, theirs: theirs.replace('id = "kit"', 'id = "kit2"') })
    expect(kv.text).toContain('id = "kit2"')
  })

  it("keeps the app's crons, and puts back one 1.0's toml declares that the app moved", () => {
    const crons = (list: string) => `\n[triggers]\ncrons = [\n${list}]\n`
    const pin = `${base}${crons('  "0 4 * * *",\n  "16 * * * *",    # Hourly at :16\n')}`
    const ours = `${base}${crons('  "0 4 * * *",\n  "15 * * * *",    # Hourly at :15, with the facts\n  "30 2 * * *",\n')}`
    const later = `${theirs}${crons('  "0 4 * * *",\n  "16 * * * *",    # Hourly at :16 — sweep lost runs\n')}`
    const r = carryToml({ base: pin, ours, theirs: later })
    expect(r.problem).toBeNull()
    expect(r.restored).toEqual(['16 * * * *'])
    expect(r.text).toContain(
      'crons = [\n  "0 4 * * *",\n  "15 * * * *",    # Hourly at :15, with the facts\n  "30 2 * * *",\n  "16 * * * *",    # Hourly at :16 — sweep lost runs\n]'
    )
    // Nothing to put back when the app kept them.
    expect(carryToml({ base: pin, ours: pin, theirs: later }).restored).toEqual([])
  })

  it('merges a dotenv file the same way', () => {
    const r = mergeKeyed({ base: 'A=1\n', ours: 'A=1\nMINE=2\n', theirs: 'A=1\nNEW=3\n' }, 'dotenv')
    expect(r.text).toBe('A=1\nMINE=2\nNEW=3\n')
  })
})

describe('test ports', () => {
  const compose = (pg: number, proxy: number, extra = '') =>
    `# Test Postgres on ${pg}.\nservices:\n  postgres-test:\n    image: pgvector/pgvector:pg17\n    ports:\n      - "${pg}:5432"\n${extra}  neon-proxy-test:\n    ports:\n      - "${proxy}:4444"\n`
  const env = (pg: number) =>
    `# Test database (host port ${pg}).\nDATABASE_URL=postgresql://test:test@localhost:${pg}/acme_test\nAPP_DATABASE_URL=postgresql://rocketflare_app:x@localhost:${pg}/acme_test\n`

  it("keeps the app's test ports in 1.0's compose file and .env.test, and covers a file that changed only them", () => {
    const r = carryTestPorts({
      old: { [COMPOSE_TEST]: compose(5633, 4633), [ENV_TEST]: env(5633) },
      pin: { [COMPOSE_TEST]: compose(5433, 4433), [ENV_TEST]: env(5433) },
      now: {
        [COMPOSE_TEST]: compose(5433, 4433, '    command: postgres -c max_connections=300\n'),
        [ENV_TEST]: env(5433),
      },
    })
    expect(r.map).toEqual({ 5433: 5633, 4433: 4633 })
    expect(Object.fromEntries(r.writes.map(w => [w.path, w.text]))).toEqual({
      [COMPOSE_TEST]: compose(5633, 4633, '    command: postgres -c max_connections=300\n'),
      [ENV_TEST]: env(5633),
    })
    expect(r.onlyPorts).toEqual({ [COMPOSE_TEST]: true, [ENV_TEST]: true })
  })

  it("raises no config item for a test file the ports carry covered, nor for a JSON file's $schema alone", () => {
    const old: Record<string, string> = {
      [COMPOSE_TEST]: compose(5633, 4633),
      [ENV_TEST]: env(5633),
      'biome.json':
        '{\n  "$schema": "https://biomejs.dev/schemas/2.6.8/schema.json",\n  "x": 1\n}\n',
    }
    const pin: Record<string, string> = {
      [COMPOSE_TEST]: compose(5433, 4433),
      [ENV_TEST]: env(5433),
      'biome.json':
        '{\n  "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json",\n  "x": 1\n}\n',
    }
    // After the dev-vars seam: 1.0's files with the app's ports, 1.0's own changes on top.
    const now: Record<string, string> = {
      [COMPOSE_TEST]: compose(5633, 4633, '    command: postgres -c max_connections=300\n'),
      [ENV_TEST]: `${env(5633)}NEW_IN_1_0=1\n`,
      'biome.json':
        '{\n  "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json",\n  "x": 2\n}\n',
    }
    const files = Object.keys(old).map(p => ({
      id: `edited-${p}`,
      path: p,
      class: 'edited',
      area: 'config',
      home: { kind: 'scaffold', path: p },
    }))
    const r = configSeam.run({
      inventory: { files },
      old: (p: string) => old[p] ?? null,
      pin: (p: string) => pin[p] ?? null,
      now: (p: string) => now[p] ?? null,
    })
    expect(r.leftovers).toEqual([])
    expect(r.covers.sort()).toEqual(files.map(f => f.id).sort())
    expect(onlySchemaChanged(pin['biome.json'], old['biome.json'])).toBe(true)
    expect(
      onlySchemaChanged(pin['biome.json'], old['biome.json'].replace('"x": 1', '"x": 3'))
    ).toBe(false)
  })

  it("writes nothing for an app on the kit's ports", () => {
    const same = { [COMPOSE_TEST]: compose(5433, 4433), [ENV_TEST]: env(5433) }
    expect(carryTestPorts({ old: same, pin: same, now: same })).toEqual({
      map: {},
      writes: [],
      onlyPorts: {},
    })
  })
})

describe('dev vars: the app’s own keys', () => {
  const run = (
    ours: string,
    toml = '[vars]\nAPP_ENV = "development"\n',
    extra: { old?: Record<string, string>; now?: Record<string, string> } = {}
  ) => {
    const pin = 'OAUTH_ENCRYPTION_KEY=\n'
    const files: Record<string, Record<string, string>> = {
      old: { [DEV_VARS_EXAMPLE]: ours, 'apps/web/wrangler.toml': toml, ...extra.old },
      pin: { [DEV_VARS_EXAMPLE]: pin },
      now: { [DEV_VARS_EXAMPLE]: `${pin}EMAIL_SENDER=resend\n`, ...extra.now },
    }
    return devVarsSeam.run({
      old: (p: string) => files.old[p] ?? null,
      pin: (p: string) => files.pin[p] ?? null,
      now: (p: string) => files.now[p] ?? null,
      oldPaths: () => Object.keys(files.old),
      nowPaths: () => Object.keys(files.now),
      inventoryId: () => null,
      legacyRole: 'app_user',
    })
  }

  it('names the keys the app added and where 1.0 declares a secret', () => {
    const r = run('OAUTH_ENCRYPTION_KEY=\nPAYMENTS_API_KEY=\n')
    const item = r.leftovers.find((l: { key: string }) => l.key === 'app-secrets')
    expect(item?.paths).toEqual(['.rocketflare.json'])
    expect(item?.title).toContain('PAYMENTS_API_KEY')
    expect(item?.title).toContain('.rocketflare.json `secrets`')
  })

  it("counts a key the app's toml declares in [vars] as that var set locally, not a secret", () => {
    const toml = '[vars]\nAPP_ENV = "development"\nACME_REGION = "eu"\n'
    const varOnly = run('OAUTH_ENCRYPTION_KEY=\nACME_REGION=eu\n', toml)
    expect(varOnly.leftovers.map((l: { key: string }) => l.key)).not.toContain('app-secrets')
    const both = run('OAUTH_ENCRYPTION_KEY=\nACME_REGION=eu\nPAYMENTS_API_KEY=\n', toml)
    const item = both.leftovers.find((l: { key: string }) => l.key === 'app-secrets')
    expect(item?.title).toContain('the app added PAYMENTS_API_KEY to')
  })

  it('leaves out a key an installed plugin declares, and says the whole instruction', () => {
    const manifest = JSON.stringify({
      id: 'reports',
      vars: [
        { key: 'REPORTS_TOKEN', secret: true },
        { name: 'REPORTS_REPO', description: 'the repository' },
      ],
    })
    const ours = 'OAUTH_ENCRYPTION_KEY=\nREPORTS_TOKEN=\nREPORTS_REPO=\nPAYMENTS_API_KEY=\n'
    for (const extra of [
      { old: { 'apps/web/src/plugins/reports/plugin.json': manifest } },
      { now: { 'packages/plugin-reports/plugin.json': manifest } },
    ]) {
      const r = run(ours, undefined, extra)
      const item = r.leftovers.find((l: { key: string }) => l.key === 'app-secrets')
      expect(item?.title).toContain('the app added PAYMENTS_API_KEY to')
      expect(item?.title).not.toContain('REPORTS_')
      expect(item?.title).toMatch(/is no longer needed: remove it$/)
    }
    const only = run('OAUTH_ENCRYPTION_KEY=\nREPORTS_TOKEN=\n', undefined, {
      old: { 'apps/web/src/plugins/reports/plugin.json': manifest },
    })
    expect(only.leftovers.map((l: { key: string }) => l.key)).not.toContain('app-secrets')
  })

  it('makes no secrets item when the app added no key', () => {
    const r = run('OAUTH_ENCRYPTION_KEY=\n')
    expect(r.leftovers.map((l: { key: string }) => l.key)).not.toContain('app-secrets')
  })
})

describe('migrations', () => {
  const journal = { 'meta/_journal.json': '{ "entries": [] }\n' }
  it('rewrites the legacy role in role positions only', () => {
    const r = rewriteMigrations(
      { ...journal, '0001.sql': 'GRANT SELECT ON t TO "acme_desk_app";\n' },
      'acme_desk_app'
    )
    expect(r.refused).toEqual([])
    expect(r.files['0001.sql']).toBe('GRANT SELECT ON t TO "rocketflare_app";\n')
  })

  it('refuses, changing nothing, when the role’s name appears elsewhere', () => {
    const files = { ...journal, '0001.sql': "INSERT INTO notes VALUES ('acme_desk_app');\n" }
    const r = rewriteMigrations(files, 'acme_desk_app')
    expect(r.refused.length).toBeGreaterThan(0)
    expect(r.files).toEqual(files)
  })
})

describe('config (package.json)', () => {
  it('adds the app’s dependencies and scripts; a changed version is an item', () => {
    const base = JSON.stringify({
      name: 'a',
      dependencies: { zod: '4.0.0' },
      scripts: { dev: 'x' },
    })
    const ours = JSON.stringify({
      name: 'a',
      dependencies: { zod: '4.1.0', dayjs: '1.0.0' },
      scripts: { dev: 'x', mine: 'y' },
    })
    const theirs = JSON.stringify({
      name: 'a',
      dependencies: { zod: '4.2.0' },
      scripts: { dev: 'z' },
    })
    const r = carryPackageJson({ base, ours, theirs })
    const out = JSON.parse(r.text)
    expect(out.dependencies).toEqual({ zod: '4.2.0', dayjs: '1.0.0' })
    expect(out.scripts).toEqual({ dev: 'z', mine: 'y' })
    expect(r.items.map(i => i.key)).toEqual(['dependencies.zod'])
  })

  it("raises no item for a field holding an earlier kit release's text, only for the app's own", () => {
    const base = JSON.stringify({ name: 'a', description: 'Acme kit web app: Hono + React' })
    const theirs = JSON.stringify({ name: 'a', description: 'Acme web app, 1.0' })
    const earlier = JSON.stringify({ name: 'a', description: 'Acme kit web app' })
    const stale = carryPackageJson({
      base,
      ours: JSON.stringify({ name: 'a', description: 'Acme kit web app' }),
      theirs,
      history: [earlier, base],
    })
    expect(stale.items).toEqual([])
    expect(stale.stale).toEqual(['description'])
    expect(JSON.parse(stale.text).description).toBe('Acme web app, 1.0')
    const own = carryPackageJson({
      base,
      ours: JSON.stringify({ name: 'a', description: 'Receipts for Acme Ltd' }),
      theirs,
      history: [earlier, base],
    })
    expect(own.items.map(i => i.key)).toEqual(['description'])
  })
})

describe('release (the root version and CHANGELOG.md)', () => {
  const planted = `${JSON.stringify({ name: 'acme', version: '0.1.0', private: true }, null, 2)}\n`
  const EMPTY = '# Changelog\n\n## Unreleased\n'
  const HISTORY = '# Changelog\n\n## Unreleased\n\n## 0.1.2\n\nFixes.\n\n## 0.1.1\n\nMore.\n'
  const run = (old: Record<string, string>, now: Record<string, string> = {}) => {
    const at = (files: Record<string, string>) => (p: string) => files[p] ?? null
    const bytes = (files: Record<string, string>) => (p: string) =>
      p in files ? Buffer.from(files[p] as string) : null
    const nowFiles = { 'package.json': planted, 'CHANGELOG.md': EMPTY, ...now }
    return releaseSeam.run({
      old: at(old),
      oldBytes: bytes(old),
      now: at(nowFiles),
      nowBytes: bytes(nowFiles),
      carryIds: (id: string) => (id === 'release' && 'CHANGELOG.md' in old ? ['carry-log'] : []),
    })
  }
  const written = (r: ReturnType<typeof run>, p: string) => {
    const w = r.writes.find((x: { path: string }) => x.path === p)
    return w ? (w.text ?? w.bytes.toString('utf8')) : null
  }

  it("keeps the app's released version and its changelog over the ones the rename restarted", () => {
    const r = run({
      'package.json': planted.replace('0.1.0', '0.1.2'),
      'CHANGELOG.md': HISTORY,
    })
    expect(JSON.parse(written(r, 'package.json'))).toEqual({
      name: 'acme',
      version: '0.1.2',
      private: true,
    })
    expect(written(r, 'CHANGELOG.md')).toBe(HISTORY)
    expect(r.leftovers).toEqual([])
    expect(r.covers).toEqual(['carry-log'])
    expect(r.notes.join('\n')).toContain('0.1.2')
  })

  it('sets the version on the file an earlier seam wrote, keeping what that seam added', () => {
    const configured = planted.replace(
      '"private": true',
      '"private": true,\n  "scripts": { "a": "b" }'
    )
    const r = run(
      { 'package.json': planted.replace('0.1.0', '2.3.4'), 'CHANGELOG.md': HISTORY },
      { 'package.json': configured }
    )
    expect(JSON.parse(written(r, 'package.json'))).toMatchObject({
      version: '2.3.4',
      scripts: { a: 'b' },
    })
  })

  it('writes no package.json when the app never moved its version from 0.1.0', () => {
    const r = run({ 'package.json': planted, 'CHANGELOG.md': EMPTY })
    expect(written(r, 'package.json')).toBeNull()
    expect(written(r, 'CHANGELOG.md')).toBeNull()
    expect(r.leftovers).toEqual([])
    expect(r.notes.join('\n')).toContain('0.1.0')
  })

  it("leaves 1.0's empty CHANGELOG.md when the app had none, and says so", () => {
    const r = run({ 'package.json': planted.replace('0.1.0', '0.3.0') })
    expect(written(r, 'CHANGELOG.md')).toBeNull()
    expect(JSON.parse(written(r, 'package.json')).version).toBe('0.3.0')
    expect(r.covers).toEqual([])
    expect(r.notes.join('\n')).toMatch(/the app had none/)
  })

  it("is an item, not a guess, when the app's root package.json does not parse", () => {
    const r = run({ 'package.json': '{ "version": ', 'CHANGELOG.md': HISTORY })
    expect(written(r, 'package.json')).toBeNull()
    expect(r.leftovers.map((l: { key: string }) => l.key)).toEqual(['version'])
    expect(written(r, 'CHANGELOG.md')).toBe(HISTORY)
  })

  describe('LICENSE and SECURITY.md (the app’s legal and disclosure choices)', () => {
    const KIT_LICENSE = 'MIT License\n\nCopyright (c) 2026 The Kit\n'
    const NEW_KIT_LICENSE = 'MIT License\n\nCopyright (c) 2026-2027 The Kit\n'
    const OWN_LICENSE =
      'Copyright (c) 2026 Acme. All rights reserved.\nProprietary and confidential.\n'
    const KIT_SECURITY = '# Security\n\nReport to the kit.\n'
    const OWN_SECURITY = '# Security\n\nReport to security@acme.example.\n'
    const legal = (
      old: Record<string, string>,
      pin: Record<string, string>,
      nowExtra: Record<string, string> = { 'LICENSES/kit-MIT.txt': NEW_KIT_LICENSE }
    ) => {
      const at = (files: Record<string, string>) => (p: string) => files[p] ?? null
      const bytes = (files: Record<string, string>) => (p: string) =>
        p in files ? Buffer.from(files[p] as string) : null
      const oldFiles = { 'package.json': planted, ...old }
      const nowFiles = {
        'package.json': planted,
        'CHANGELOG.md': EMPTY,
        LICENSE: NEW_KIT_LICENSE,
        'SECURITY.md': KIT_SECURITY,
        ...nowExtra,
      }
      return releaseSeam.run({
        old: at(oldFiles),
        oldBytes: bytes(oldFiles),
        pin: at(pin),
        now: at(nowFiles),
        nowBytes: bytes(nowFiles),
        carryIds: (id: string) => (id === 'release' ? ['carry-legal'] : []),
      })
    }

    it('carries a LICENSE and SECURITY.md the app changed, whole, so a replant never relicenses it', () => {
      const r = legal(
        { LICENSE: OWN_LICENSE, 'SECURITY.md': OWN_SECURITY },
        { LICENSE: KIT_LICENSE, 'SECURITY.md': KIT_SECURITY }
      )
      expect(written(r, 'LICENSE')).toBe(OWN_LICENSE)
      expect(written(r, 'SECURITY.md')).toBe(OWN_SECURITY)
      expect(r.covers).toEqual(['carry-legal'])
      expect(r.notes.join('\n')).toMatch(/LICENSE: the app's own[^\n]*carried whole/)
    })

    it("keeps the kit's MIT notice beside the app's own LICENSE: 1.0's LICENSES/kit-MIT.txt, or written from 1.0's LICENSE", () => {
      const kept = legal({ LICENSE: OWN_LICENSE }, { LICENSE: KIT_LICENSE })
      expect(written(kept, 'LICENSES/kit-MIT.txt')).toBeNull()
      expect(kept.notes.join('\n')).toMatch(/kit's notice stays in LICENSES\/kit-MIT\.txt/)
      const missing = legal({ LICENSE: OWN_LICENSE }, { LICENSE: KIT_LICENSE }, {})
      expect(written(missing, 'LICENSE')).toBe(OWN_LICENSE)
      expect(written(missing, 'LICENSES/kit-MIT.txt')).toBe(NEW_KIT_LICENSE)
    })

    it("takes 1.0's when the app left the kit's file as it was at the pin", () => {
      const r = legal(
        { LICENSE: KIT_LICENSE, 'SECURITY.md': KIT_SECURITY },
        { LICENSE: KIT_LICENSE, 'SECURITY.md': KIT_SECURITY }
      )
      expect(written(r, 'LICENSE')).toBeNull()
      expect(written(r, 'SECURITY.md')).toBeNull()
    })

    it('carries the app’s file when the pin has none to compare with, and keeps 1.0’s when the app deleted it', () => {
      const own = legal({ LICENSE: OWN_LICENSE }, {})
      expect(written(own, 'LICENSE')).toBe(OWN_LICENSE)
      const deleted = legal({}, { LICENSE: KIT_LICENSE })
      expect(written(deleted, 'LICENSE')).toBeNull()
      expect(deleted.leftovers.map((l: { key: string }) => l.key)).toEqual(['LICENSE'])
    })
  })
})

describe('brand', () => {
  const pin = {
    appInfo: "export const APP_NAME = 'Acme Desk'\nexport const APP_TAGLINE = 'x'\n",
    loginPanel: "export const panel = { art: 'rocket' }\n",
  }
  const now = {
    brand:
      "export const BRAND = Object.freeze({\n  slug: 'acme-desk',\n  name: 'Acme Desk',\n  tagline: 'x',\n})\n",
    brandIndex: "export const brand: KitBrand = {\n  ...BRAND,\n  loginPanelArt: 'rocket',\n}\n",
  }

  it('sets the app’s values in src/brand.ts and ui/brand/', () => {
    const old = { ...pin, appInfo: pin.appInfo.replace("'Acme Desk'", "'Acme Helpdesk'") }
    const r = carryBrand({ old, pin, now, slug: 'acme-desk' })
    expect(r.values.name).toBe('Acme Helpdesk')
    expect(r.files[NEW.brand]).toContain("name: 'Acme Helpdesk'")
    expect(r.leftovers).toEqual([])
  })

  it("takes the sign-in panel's tagline and art from the app's tomls when they set them", () => {
    // The 0.x code kept the kit's defaults; the deployment's [vars] said what the app shows.
    const old = {
      ...pin,
      loginPanel: "export const LOGIN_PANEL = { tagline: 'The kit sentence.', art: 'rocket' }\n",
    }
    const toml =
      '[vars]\nAPP_NAME = "Acme Desk"\nAPP_TAGLINE = "Wine, and the people who sell it"\nLOGIN_PANEL_ART = "none"\n'
    expect(brandVars(toml)).toEqual({
      tagline: 'Wine, and the people who sell it',
      loginPanelArt: 'none',
    })
    const r = carryBrand({ old, pin, now, slug: 'acme-desk', vars: brandVars(toml) })
    expect(r.values).toMatchObject({
      tagline: 'Wine, and the people who sell it',
      loginPanelArt: 'none',
    })
    expect(r.files[NEW.brand]).toContain("tagline: 'Wine, and the people who sell it'")
    expect(r.files[NEW.brandIndex]).toContain("loginPanelArt: 'none'")
    expect(r.notes.join('\n')).toContain('from the tomls')
    // A blank var, or an art the kit does not draw, is no value: the code's stands.
    expect(brandVars('[vars]\nAPP_TAGLINE = ""\nLOGIN_PANEL_ART = "fireworks"\n')).toEqual({})
    expect(brandVars(null)).toEqual({})
    // A var still at the kit's own value (its 0.x toml ships both) says nothing about the app.
    const kitToml = '[vars]\nAPP_TAGLINE = "The kit sentence."\nLOGIN_PANEL_ART = "rocket"\n'
    expect(brandVars(kitToml.replace('"rocket"', '"none"'), kitToml)).toEqual({
      loginPanelArt: 'none',
    })
    expect(brandVars(kitToml, kitToml)).toEqual({})
  })

  it('makes an edit beyond the value an item, with its diff', () => {
    const old = { ...pin, appInfo: `${pin.appInfo}export const EXTRA = 1\n` }
    const r = carryBrand({ old, pin, now, slug: 'acme-desk' })
    expect(r.leftovers.map(l => l.key)).toEqual(['beyond:appInfo'])
    expect(r.leftovers[0].paths).toEqual([OLD.appInfo])
    expect(r.leftovers[0].detail).toContain('+export const EXTRA = 1')
  })

  it("links an edit beyond the brand value to the inventory's item for that file: one item, not two", () => {
    const old = { ...pin, appInfo: `${pin.appInfo}export const EXTRA = 1\n` }
    const r = brandSeam.run({
      old: (p: string) =>
        p === OLD.appInfo ? old.appInfo : p === OLD.loginPanel ? old.loginPanel : null,
      pin: (p: string) =>
        p === OLD.appInfo ? pin.appInfo : p === OLD.loginPanel ? pin.loginPanel : null,
      now: (p: string) =>
        p === NEW.brand ? now.brand : p === NEW.brandIndex ? now.brandIndex : null,
      oldBytes: () => null,
      nowBytes: () => null,
      nowPaths: () => [],
      names: { slug: 'acme-desk' },
      inventory: { files: [{ id: 'edited-appinfo', path: OLD.appInfo, class: 'edited' }] },
      carryIds: () => [],
      pathOfId: () => '',
    })
    expect(
      r.leftovers.map((l: { key: string; inventory?: string }) => [l.key, l.inventory])
    ).toEqual([['beyond:appInfo', 'edited-appinfo']])
  })

  describe('the drawn mark', () => {
    const PIN_MARK = `export function LogoMark() {
  return <BundledMark />
}

function BundledMark({ size = 24 }: { size?: number }) {
  return <svg width={size}><circle r={4} /></svg>
}
`
    // The app's mark reads a hook and a module-scope constant beside it in the 0.x file.
    const APP_MARK = `import { useId } from 'react'
import { ICON } from './icons'

const FEATHER = 'M0 0L10 10'
const FEATHER_ID = \`feather-\${FEATHER.length}\`

export function LogoMark() {
  return <BundledMark />
}

function BundledMark({ size = 24 }: { size?: number }) {
  const id = useId()
  return <svg width={size} aria-label={ICON.label}><path id={id + FEATHER_ID} d={FEATHER} /></svg>
}
`
    const NOW_MARK = `import type { ReactNode } from 'react'

export function BrandMark({ size = 24 }: { size?: number }): ReactNode {
  return <svg width={size}><circle r={4} /></svg>
}
`

    it('brings the module-scope names the carried mark reads: its imports and constants', () => {
      // Without `ICON`, whose import (a relative path) the next test leaves out.
      const app = APP_MARK.replace("import { ICON } from './icons'\n", '').replace(
        ' aria-label={ICON.label}',
        ''
      )
      const r = carryBrand({
        old: { ...pin, logoMark: app },
        pin: { ...pin, logoMark: PIN_MARK },
        now: { ...now, brandMark: NOW_MARK },
        slug: 'acme-desk',
      })
      const text = r.files[NEW.brandMark]
      expect(text).toBe(`import type { ReactNode } from 'react'
import { useId } from 'react'

const FEATHER = 'M0 0L10 10'

const FEATHER_ID = \`feather-\${FEATHER.length}\`

export function BrandMark({ size = 24 }: { size?: number }): ReactNode {
  const id = useId()
  return <svg width={size}><path id={id + FEATHER_ID} d={FEATHER} /></svg>
}
`)
      expect(r.leftovers.filter(l => l.key.startsWith('scope:'))).toEqual([])
    })

    describe('its doc comment', () => {
      const KIT_DOC = '/**\n * The Rocketflare mark: a rocket launching from a cloud.\n */\n'
      const TEN_DOC = "/**\n * The app's mark: the Rocketflare rocket. Replace the drawing.\n */\n"
      const withDoc = (text: string, doc: string, fn: string) => text.replace(fn, `${doc}${fn}`)
      const pinMark = withDoc(PIN_MARK, KIT_DOC, 'function BundledMark')
      const nowMark = withDoc(NOW_MARK, TEN_DOC, 'export function BrandMark')
      const appMark = PIN_MARK.replace('<circle r={4} />', '<path d="M0 0L9 9" />')

      it('carries the app’s own comment in place of 1.0’s, and leaves no item for it', () => {
        const OWN = '/**\n * The Acme feather, drawn in one stroke.\n */\n'
        const r = carryBrand({
          old: { ...pin, logoMark: withDoc(appMark, OWN, 'function BundledMark') },
          pin: { ...pin, logoMark: pinMark },
          now: { ...now, brandMark: nowMark },
          slug: 'acme-desk',
        })
        const text = r.files[NEW.brandMark]
        expect(text).toContain(`${OWN}export function BrandMark`)
        expect(text).toContain('M0 0L9 9')
        expect(text).not.toContain('rocket')
        expect(r.leftovers.map(l => l.key)).toEqual([])
      })

      it('drops the kit’s description when the app kept the kit’s comment or wrote none', () => {
        for (const app of [withDoc(appMark, KIT_DOC, 'function BundledMark'), appMark]) {
          const r = carryBrand({
            old: { ...pin, logoMark: app },
            pin: { ...pin, logoMark: pinMark },
            now: { ...now, brandMark: nowMark },
            slug: 'acme-desk',
          })
          const text = r.files[NEW.brandMark]
          expect(text).toContain(`${NEUTRAL_MARK_COMMENT}\nexport function BrandMark`)
          expect(text).not.toContain('rocket')
        }
      })
    })

    it('places a carried constant, with its own comment, below the imports of a 1.0 file that has none', () => {
      // 1.0's BrandMark.tsx starts with the mark's doc comment and imports nothing.
      const now10 = `/**\n * The app's mark: the Rocketflare rocket.\n */\nexport function BrandMark({ size = 24 }: { size?: number }) {\n  return <svg width={size}><circle r={4} /></svg>\n}\n`
      const app = `import { useId } from 'react'

/** The feather's outline, one stroke. */
const FEATHER = 'M0 0L10 10'

// The id prefix of its gradient.
const FEATHER_ID = 'feather'

export function LogoMark() {
  return <BundledMark />
}

function BundledMark({ size = 24 }: { size?: number }) {
  const id = useId()
  return <svg width={size}><path id={id + FEATHER_ID} d={FEATHER} /></svg>
}
`
      const r = carryBrand({
        old: { ...pin, logoMark: app },
        pin: { ...pin, logoMark: PIN_MARK },
        now: { ...now, brandMark: now10 },
        slug: 'acme-desk',
      })
      const text = r.files[NEW.brandMark]
      expect(text).toBe(`import { useId } from 'react'

/** The feather's outline, one stroke. */
const FEATHER = 'M0 0L10 10'

// The id prefix of its gradient.
const FEATHER_ID = 'feather'

${NEUTRAL_MARK_COMMENT}
export function BrandMark({ size = 24 }: { size?: number }) {
  const id = useId()
  return <svg width={size}><path id={id + FEATHER_ID} d={FEATHER} /></svg>
}
`)
    })

    it('carries nothing, and leaves an item, when a name it reads comes by a relative path', () => {
      const r = carryBrand({
        old: { ...pin, logoMark: APP_MARK },
        pin: { ...pin, logoMark: PIN_MARK },
        now: { ...now, brandMark: NOW_MARK },
        slug: 'acme-desk',
      })
      expect(r.files[NEW.brandMark]).toBeUndefined()
      const item = r.leftovers.find(l => l.key === 'scope:logoMark')
      expect(item?.paths).toEqual([OLD.logoMark, NEW.brandMark])
      expect(item?.title).toContain('`ICON`')
    })
  })

  it('refuses to accept a planted slug that is not the app’s', () => {
    const r = carryBrand({ old: pin, pin, now, slug: 'other' })
    expect(r.leftovers.map(l => l.key)).toEqual(['slug'])
  })

  it('names the scaffold tests that pin the sign-in art, and none for a name (they read BRAND)', () => {
    const PINS = 'apps/web/tests/ui/brand-pins.test.tsx'
    const NAMED = 'apps/web/tests/ui/title.test.tsx'
    const tree: Record<string, string> = {
      [NEW.brand]: now.brand,
      [NEW.brandIndex]: now.brandIndex,
      [PINS]: "expect(panel.getAttribute('data-art')).toBe('rocket')\n",
      [NAMED]: 'expect(screen.getByText(BRAND.name)).toBeTruthy()\n',
    }
    const oldTree: Record<string, string> = {
      [OLD.appInfo]: pin.appInfo.replace("'Acme Desk'", "'Acme Helpdesk'"),
      [OLD.loginPanel]: "export const LOGIN_PANEL = { art: 'type' }\n",
    }
    const pinTree: Record<string, string> = {
      [OLD.appInfo]: pin.appInfo,
      [OLD.loginPanel]: "export const LOGIN_PANEL = { art: 'rocket' }\n",
    }
    const r = brandSeam.run({
      old: (p: string) => oldTree[p] ?? null,
      pin: (p: string) => pinTree[p] ?? null,
      now: (p: string) => tree[p] ?? null,
      oldBytes: () => null,
      nowBytes: () => null,
      nowPaths: () => Object.keys(tree),
      names: { slug: 'acme-desk' },
      carryIds: () => [],
      pathOfId: () => '',
    })
    const tests = r.leftovers.filter((l: { key: string }) => l.key.endsWith('tests'))
    expect(tests.map((l: { paths: string[] }) => l.paths)).toEqual([[PINS]])
    expect(tests[0].title).toContain('"type"')
  })
})

describe('theme', () => {
  // The kit's own 1.x files: what a carry starts from.
  const kitText = (rel: string) => readFileSync(path.resolve(__dirname, '../../../..', rel), 'utf8')
  const appTheme = () => {
    // A brand primary in the DaisyUI tokens, and the app's own surface tint in theme.css: the
    // shape the floors tripped on (the brand grey on the kit's fallback tint, 4.45:1).
    const tokens = kitText(TOKENS).replace(
      '--color-primary: oklch(0.5 0.108 35);',
      '--color-primary: #6d6e71;'
    )
    const theme = kitText(THEME_CSS).replace(
      '--surface-active: oklch(0.95 0.02 35);',
      '--surface-active: color-mix(in srgb, #6d6e71 10%, #ffffff);'
    )
    return { tokens, theme, kitCss: kitText(KIT_CSS) }
  }

  it("gives the fallbacks the app's own surface a contrast floor pairs with its colours", () => {
    const r = fallbackFloors(appTheme())
    expect(r.failing).toEqual([])
    expect(r.added).toEqual(['light --surface-active'])
    expect(r.text).toContain(
      '[data-theme="rocketflare-light"] {\n  --surface-active: color-mix(in srgb, #6d6e71 10%, #ffffff);\n}'
    )
    // Run again on its own output, it adds nothing.
    expect(fallbackFloors({ ...appTheme(), tokens: r.text as string }).text).toBeNull()
  })

  it('leaves a floor the app’s own declarations cannot meet as an item, not a surprise', () => {
    const { tokens, kitCss } = appTheme()
    // theme.css keeps the kit's tint, so nothing of the app's own meets the floor.
    const r = fallbackFloors({ tokens, theme: kitText(THEME_CSS), kitCss })
    expect(r.text).toBeNull()
    expect(r.failing).toEqual([
      expect.stringMatching(/^light: --color-primary on --surface-active: 4\.\d+:1 < 4\.5:1$/),
    ])
    const carried = carryTheme({
      old: { [TOKENS]: tokens.replace(/rocketflare-/g, 'acme-desk-'), [INDEX_CSS]: null },
      pin: { [TOKENS]: kitText(TOKENS).replace(/rocketflare-/g, 'acme-desk-'), [INDEX_CSS]: null },
      now: {
        [TOKENS]: kitText(TOKENS),
        [THEME_CSS]: kitText(THEME_CSS),
        [INDEX_CSS]: '',
        [KIT_CSS]: kitCss,
      },
      slug: 'acme-desk',
    })
    const floors = carried.leftovers.filter((l: { key: string }) => l.key.endsWith('floors'))
    expect(floors).toHaveLength(1)
    expect(floors[0].title).toContain('--color-primary on --surface-active')
  })

  it('moves the app’s token and surface changes into 1.0’s files under the fixed names', () => {
    const tokens = (c: string) =>
      `@plugin "daisyui/theme" {\n  name: "acme-desk-light";\n  --color-primary: ${c};\n}\n`
    const old = {
      [TOKENS]: tokens('blue'),
      [INDEX_CSS]:
        '[data-theme="acme-desk-light"] {\n  --rail: red;\n}\n.mine {\n  color: red;\n}\n',
    }
    const pin = {
      [TOKENS]: tokens('orange'),
      [INDEX_CSS]: '[data-theme="acme-desk-light"] {\n  --rail: grey;\n}\n',
    }
    const now = {
      [TOKENS]: tokens('orange').replace('acme-desk-light', 'rocketflare-light'),
      [THEME_CSS]: '[data-theme="rocketflare-light"] {\n  --rail: grey;\n}\n',
      [INDEX_CSS]: '@import "./theme.css";\n',
    }
    const r = carryTheme({ old, pin, now, slug: 'acme-desk' })
    expect(r.leftovers).toEqual([])
    expect(r.files[TOKENS]).toContain('--color-primary: blue')
    expect(r.files[TOKENS]).toContain('rocketflare-light')
    expect(r.files[THEME_CSS]).toContain('--rail: red')
    expect(r.files[INDEX_CSS]).toContain('.mine')
  })

  it("reads the app's renamed theme names from its ThemeToggle, and carries a toggle that only renamed them", () => {
    const toggle = (n: string, extra = '') =>
      `export const THEMES = ['${n}-light', '${n}-dark'] as const\nconst isLight = theme === '${n}-light'\n${extra}`
    expect(themePrefixOf(toggle('acme'))).toBe('acme')
    expect(themePrefixOf('export const x = 1\n')).toBeNull()
    // The copy renamed `acme-desk-*` to `acme-*`: its tokens are still carried under the fixed names.
    const tokens = (n: string, c: string) =>
      `@plugin "daisyui/theme" {\n  name: "${n}-light";\n  --color-primary: ${c};\n}\n`
    const r = carryTheme({
      old: { [TOKENS]: tokens('acme', 'blue'), [INDEX_CSS]: '' },
      pin: { [TOKENS]: tokens('acme-desk', 'orange'), [INDEX_CSS]: '' },
      now: {
        [TOKENS]: tokens('rocketflare', 'orange'),
        [THEME_CSS]: '',
        [INDEX_CSS]: '@import "./theme.css";\n',
      },
      slug: 'acme-desk',
      prefix: 'acme',
    })
    expect(r.leftovers).toEqual([])
    expect(r.files[TOKENS]).toContain('--color-primary: blue')
    expect(r.files[TOKENS]).not.toContain('acme-light')
    // Only the names changed: nothing left; another change: an item.
    expect(
      carryThemeToggle({
        old: toggle('acme'),
        pin: toggle('acme-desk'),
        slug: 'acme-desk',
        prefix: 'acme',
      })
    ).toBeNull()
    expect(
      carryThemeToggle({
        old: toggle('acme', 'export const sticky = true\n'),
        pin: toggle('acme-desk'),
        slug: 'acme-desk',
        prefix: 'acme',
      })?.paths
    ).toEqual(['apps/web/src/ui/components/ThemeToggle.tsx'])
  })
})

describe('theme: index.html and theme-init.js', () => {
  const html = (theme: string, title: string) =>
    `<!DOCTYPE html>\n<html lang="en"${theme}>\n  <head><title>${title}</title></head>\n</html>\n`
  const at = (name: string) => ` data-theme="${name}"`
  const args = (old: string, pin: string, now: string) => ({
    path: 'apps/web/src/ui/index.html',
    old,
    pin,
    now,
    slug: 'acme-desk',
    prefix: 'acme-desk',
  })

  it("takes the app's page whole without the theme attributes the build now writes", () => {
    const r = carryWhole(
      args(html(at('acme-desk-light'), 'Acme'), html(at('acme-desk-light'), 'Kit'), html('', 'Kit'))
    )
    expect(r.leftover).toBeNull()
    expect(r.write).toBe(html('', 'Acme'))
  })

  it('carries nothing for a page the app left as the kit had it', () => {
    const r = carryWhole(
      args(html(at('acme-desk-light'), 'Kit'), html(at('acme-desk-light'), 'Kit'), html('', 'Kit'))
    )
    expect(r).toEqual({ write: null, leftover: null })
  })

  it('leaves an item when the app and 1.x both changed the page beyond the attributes', () => {
    const r = carryWhole(
      args(html(at('acme-desk-light'), 'Acme'), html(at('acme-desk-light'), 'Kit'), html('', 'New'))
    )
    expect(r.write).toBeNull()
    expect(r.leftover?.paths).toEqual(['apps/web/src/ui/index.html'])
  })
})

describe('runtime names', () => {
  it('keeps the CLI’s variables, folder and command', () => {
    const config = (p: string, d: string) =>
      `export const ENV_PREFIX = '${p}'\nexport const CONFIG_DIR_NAME = '${d}'\n`
    const cli =
      "const NAMES: CliNames = {\n  bin: 'acme-desk',\n  envPrefix: 'ACME_DESK',\n  configDir: '.acme-desk',\n  apiKeyPrefix: 'acme_desk_',\n}\n"
    const pkg = (bin: string) =>
      `${JSON.stringify({ name: '@acme-desk/cli', bin: { [bin]: './dist/cli.js' } }, null, 2)}\n`
    const r = carryNames({
      old: { config: config('ACME', '.acme'), pkg: pkg('acme') },
      pin: { config: config('ACME_DESK', '.acme-desk'), pkg: pkg('acme-desk') },
      now: { cli, pkg: pkg('acme-desk') },
    })
    expect(r.names).toEqual({ envPrefix: 'ACME', configDir: '.acme', bin: 'acme' })
    expect(r.files[CLI_TS]).toContain("envPrefix: 'ACME'")
    expect(r.files[CLI_TS]).toContain("configDir: '.acme'")
    expect(JSON.parse(r.files[CLI_PACKAGE]).bin).toEqual({ acme: './dist/cli.js' })
    expect(r.leftovers).toEqual([])
  })
})

describe('hooks', () => {
  const hook = (command: string) => ({ matcher: 'Write', hooks: [{ type: 'command', command }] })
  const base = JSON.stringify({ hooks: { PreToolUse: [hook('node scripts/kit-guard.mjs')] } })
  const theirs = JSON.stringify({
    hooks: { PreToolUse: [hook('node packages/kit-tools/bin/guard.mjs')] },
  })

  it('adds the app’s own hooks and settings; the old kit guard is not carried', () => {
    const ours = JSON.stringify({
      hooks: { PreToolUse: [hook('node scripts/kit-guard.mjs'), hook('node scripts/mine.mjs')] },
      permissions: { allow: ['Bash(pnpm x)'] },
    })
    const r = carryHooks({ base, ours, theirs, exists: () => true })
    const out = JSON.parse(r.text)
    expect(out.hooks.PreToolUse[0].hooks.map((h: any) => h.command)).toEqual([
      'node packages/kit-tools/bin/guard.mjs',
      'node scripts/mine.mjs',
    ])
    expect(out.permissions).toEqual({ allow: ['Bash(pnpm x)'] })
    expect(r.leftovers).toEqual([])
  })

  it('makes a hook whose script 1.0 lacks an item', () => {
    const ours = JSON.stringify({
      hooks: {
        PreToolUse: [
          hook('node scripts/kit-guard.mjs'),
          hook('node "$CLAUDE_PROJECT_DIR/scripts/gone.mjs"'),
        ],
      },
    })
    const r = carryHooks({ base, ours, theirs, exists: () => false })
    expect(r.leftovers.length).toBe(1)
    expect(r.leftovers[0].title).toContain('scripts/gone.mjs')
  })
})

describe('assembly', () => {
  const file = 'apps/web/src/app.ts'
  const base = "import { a } from './a'\n\nexport const APP_DOMAINS = [a] as const\n"

  it('takes the app’s file whole when the kit’s side did not change', () => {
    const ours = base.replace('[a]', '[a, b]')
    expect(carryAssembly({ file, base, ours, theirs: base })).toMatchObject({
      how: 'whole',
      text: ours,
    })
  })

  it('adds the app’s registrations to 1.0’s changed file', () => {
    const ours =
      "import { a } from './a'\nimport { b } from './b'\n\nexport const APP_DOMAINS = [a, b] as const\n"
    const theirs =
      "import type { X } from './x'\nimport { a } from './a'\n\nexport const APP_DOMAINS = [a] as const satisfies X\n"
    const r = carryAssembly({ file, base, ours, theirs })
    expect(r.how).toBe('merged')
    expect(r.text).toBe(
      "import type { X } from './x'\nimport { a } from './a'\nimport { b } from './b'\n\nexport const APP_DOMAINS = [a, b] as const satisfies X\n"
    )
  })

  it('proposes, never applies, an edit that is more than registrations', () => {
    const ours = `${base}export function mine() {}\n`
    const theirs = base.replace('as const', 'as const satisfies unknown')
    const r = carryAssembly({ file, base, ours, theirs })
    expect(r.how).toBe('proposal')
    expect(r.text).toBeUndefined()
    expect(r.leftovers[0].proposal?.text).toContain('export function mine')
  })

  it("raises no item when the app only removed the kit's examples, which the plant removed too", () => {
    const pin =
      "/** The kit's comment. */\nimport { exampleHr } from './example-hr'\nimport { exampleSales } from './example-sales'\nimport type { X } from './x'\n\nexport const APP_DOMAINS = [exampleHr, exampleSales] as const satisfies X\n"
    const ours =
      "/** The app's older comment. */\nimport type { X } from './x'\n\nexport const APP_DOMAINS = [] as const satisfies X\n"
    const theirs =
      "/** 1.0's comment. */\nimport type { X } from './x'\n\nexport const APP_DOMAINS = [] as const satisfies readonly X[]\n"
    const examples = ['example-hr', 'example-sales']
    expect(carryAssembly({ file, base: pin, ours, theirs, examples })).toEqual({
      text: theirs,
      how: 'examples',
      added: [],
      leftovers: [],
    })
    // Removing anything else is still the app's decision: an item.
    const alsoA = ours.replace("import type { X } from './x'\n", '')
    expect(carryAssembly({ file, base: pin, ours: alsoA, theirs, examples }).how).toBe('proposal')
  })

  it('three-way merges with git merge-file', () => {
    expect(threeWay({ base: 'a\nb\nc\n', ours: 'A\nb\nc\n', theirs: 'a\nb\nC\n' })).toEqual({
      text: 'A\nb\nC\n',
      conflicts: 0,
    })
  })
})

describe('provenance', () => {
  const expected = {
    app: { slug: 'acme-desk', display: 'Acme Desk', domain: 'acme-desk.example' },
    replanted: { from: '0.51.0', legacyRole: 'acme_desk_app' },
  }
  const theirs = {
    format: 1,
    app: expected.app,
    replanted: { ...expected.replanted, at: '2026-12-04' },
  }

  it('makes a localEdits entry on a file now in a kit package an item, with no record', () => {
    const ours = {
      app: expected.app,
      defaultPlugins: ['analytics'],
      localEdits: [{ path: 'apps/web/src/api/x.ts', kind: 'fix', reason: 'r', date: '2026-11-01' }],
    }
    const r = carryProvenance({
      ours,
      theirs,
      pinManifest: { surfaces: [] },
      expected,
      version: '1.0.0',
      movedTo: () => 'packages/kit-core/src/x.ts',
    })
    expect(r.data.defaultPlugins).toEqual(['analytics'])
    expect(r.data.ownership).toBeUndefined()
    expect(r.leftovers.map(l => l.key)).toEqual(['edit:apps/web/src/api/x.ts'])
    expect(r.leftovers[0].detail).toBe('recorded reason: r')
  })

  it('makes no second item for a recorded edit the inventory already found: one item per file', () => {
    const r = carryProvenance({
      ours: {
        app: expected.app,
        localEdits: [
          { path: 'apps/web/src/api/x.ts', kind: 'fix', reason: 'r', date: '2026-11-01' },
          { path: 'apps/web/src/api/y.ts', kind: 'change', reason: 's', date: '2026-11-01' },
        ],
      },
      theirs,
      pinManifest: { surfaces: [] },
      expected,
      version: '1.0.0',
      movedTo: (p: string) => p.replace('apps/web/src/api/', 'packages/kit-core/src/'),
      editedId: (p: string) => (p === 'apps/web/src/api/x.ts' ? 'edited-x' : null),
    })
    // The edit is the inventory's item; no record is written.
    expect(r.data.ownership).toBeUndefined()
    expect(r.leftovers.map(l => l.key)).toEqual(['edit:apps/web/src/api/y.ts'])
    expect(r.notes.join('\n')).toContain(
      'localEdits apps/web/src/api/x.ts: an edit to kit-core; it is item edited-x'
    )
  })

  it("reads a surface the app's manifest lacks but whose file it has as kept, not removed", () => {
    const pinManifest = {
      surfaces: [
        { id: 'threat-model', kind: 'doc', anchor: 'docs/THREAT-MODEL.md' },
        { id: 'example-notes', kind: 'example', anchor: 'apps/web/src/notes/index.ts' },
      ],
    }
    const r = carryProvenance({
      ours: { app: expected.app, surfaces: [] },
      theirs: { ...theirs, surfaces: pinManifest.surfaces },
      pinManifest,
      expected,
      version: '1.0.0',
      movedTo: p => p,
      appHas: p => p === 'docs/THREAT-MODEL.md',
    })
    expect(r.leftovers.map(l => l.key)).toEqual(['surface:example-notes'])
    expect(r.notes.join('\n')).toContain('the app has docs/THREAT-MODEL.md: kept (not removed)')
  })

  it('raises no item for a removed example the plant already took out of the 1.0 tree', () => {
    const pinManifest = {
      surfaces: [{ id: 'example-hr', kind: 'example', anchor: 'apps/web/src/example-hr/index.ts' }],
    }
    const args = {
      ours: { app: expected.app, surfaces: [] },
      theirs: { ...theirs, surfaces: pinManifest.surfaces },
      pinManifest,
      expected,
      version: '1.0.0',
      movedTo: (p: string) => p,
    }
    expect(carryProvenance({ ...args, treeHas: () => false }).leftovers).toEqual([])
    expect(carryProvenance({ ...args, treeHas: () => false }).notes.join('\n')).toContain(
      'the plant removed it'
    )
    // Still in the 1.0 tree: the item stands.
    expect(carryProvenance({ ...args, treeHas: () => true }).leftovers.map(l => l.key)).toEqual([
      'surface:example-hr',
    ])
  })

  it('writes no tsconfig include or Biome skip for an old ownership record: package tests are opt-in', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'rf-provenance-tiers-'))
    try {
      for (const d of ['kit-core/tests/api', 'kit-core/src', 'kit-ui/src'])
        mkdirSync(path.join(root, 'packages', d), { recursive: true })
      const files: Record<string, string> = {
        'apps/web/tsconfig.json': '{ "include": ["src/**/*"] }\n',
        'biome.json':
          '{ "files": { "includes": ["**", "!packages/kit-core", "!packages/kit-ui"] } }\n',
      }
      for (const ownership of [
        { 'kit-core': { mode: 'patch', kind: 'fix', reason: 'r', since: '1.0.0' } },
        {},
      ]) {
        expect(
          tierWrites({ root, data: { app: expected.app, ownership }, read: p => files[p] ?? null })
        ).toEqual([])
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('verifies the names the plant wrote', () => {
    const r = carryProvenance({
      ours: { app: expected.app },
      theirs: { ...theirs, app: { ...expected.app, slug: 'other' } },
      pinManifest: {},
      expected,
      version: '1.0.0',
      movedTo: p => p,
    })
    expect(r.leftovers.map(l => l.key)).toEqual(['app.slug'])
  })
})
