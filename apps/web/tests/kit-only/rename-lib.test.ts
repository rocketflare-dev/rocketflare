/**
 * `packages/kit-tools/bin/rename.mjs`'s pure half (`packages/kit-tools/src/setup/internal/rename-lib.mjs`): name derivation, the ordered
 * replacement classes and the careful-row arithmetic. No database, no filesystem — the `config`
 * project. This file is on the tool's exclusion list precisely because it asserts on the kit's
 * own token strings.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { brandHue } from '../../../../packages/kit-tools/src/design/brand.mjs'
import { themeTokens } from '../../../../packages/kit-tools/src/design/internal/contrast.mjs'
import {
  appDescription,
  applyBrand,
  applyColour,
  applyReplacements,
  applyTagline,
  BRAND_TS,
  CLASS_IDS,
  CLI_TS,
  cliNameMismatches,
  cliNamesFor,
  colourProblem,
  deriveNames,
  designTagline,
  EXCLUDED_DIRS,
  EXCLUDED_PATHS,
  hexToRgb,
  isBinary,
  isExcluded,
  isLicenceFile,
  KIT,
  outsideNameHits,
  parseArgs,
  RENAME_OFF,
  RENAME_ON,
  readCliNames,
  restartAppVersion,
  validateSlug,
} from '../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import {
  kitOnlyGlobs,
  matchesAny,
  stripKitOnlyHooks,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'

describe('deriveNames', () => {
  it('derives snake, UPPER, display and the placeholder domain from a hyphenated slug', () => {
    expect(deriveNames('my-app')).toEqual({
      slug: 'my-app',
      snake: 'my_app',
      upper: 'MY_APP',
      display: 'My App',
      domain: 'my-app.example.com',
      prefix: 'my_app_',
      colour: null,
    })
  })

  it('takes an explicit display name, domain and colour', () => {
    const names = deriveNames('acme', 'ACME Corp', { domain: 'Acme.IO', colour: '#FF0000' })
    expect(names.display).toBe('ACME Corp')
    expect(names.domain).toBe('acme.io')
    expect(names.colour).toBe('#ff0000')
    expect(names.snake).toBe('acme')
    expect(names.upper).toBe('ACME')
  })

  it('rejects a bad domain or colour', () => {
    expect(() => deriveNames('acme', undefined, { domain: 'nodots' })).toThrow(/apex host/)
    expect(() => deriveNames('acme', undefined, { colour: 'red' })).toThrow(/not a colour/)
  })

  it('refuses a multi-line display name', () => {
    // `scripts/upgrade.mjs` translates kit diffs with these replacements, and its hunk headers
    // stay valid only because a substitution moves columns and never line counts.
    expect(() => deriveNames('acme', 'Acme\nCorp')).toThrow(/single line/)
    expect(() => deriveNames('acme', 'Acme\rCorp')).toThrow(/single line/)
  })
})

describe('validateSlug', () => {
  it('accepts lowercase slugs with digits and hyphens', () => {
    expect(validateSlug('acme')).toBeNull()
    expect(validateSlug('my-app2')).toBeNull()
  })

  it('refuses the kit name, uppercase, leading digits, underscores and a trailing hyphen', () => {
    expect(validateSlug(KIT.slug)).toMatch(/kit's own name/)
    expect(validateSlug('MyApp')).toMatch(/must match/)
    expect(validateSlug('1app')).toMatch(/must match/)
    expect(validateSlug('my_app')).toMatch(/must match/)
    expect(validateSlug('my-')).toMatch(/trailing|end with a hyphen/)
    expect(validateSlug('')).toMatch(/required/)
  })
})

/** One paragraph with every token class the kit ships. */
const SAMPLE = [
  'import { x } from "@rocketflare/shared/ai/config" // @rocketflare/web',
  "ROCKETFLARE_API_KEY=… ROCKETFLARE_URL=… ENV_PREFIX = 'ROCKETFLARE'",
  "~/.rocketflare/config.json and CONFIG_DIR_NAME = '.rocketflare' and $HOME/.rocketflare",
  'noreply@rocketflare.dev app.rocketflare.dev staging.rocketflare.dev admin@rocketflare.local',
  'postgresql://rocketflare:rocketflare_pass@localhost:5432/rocketflare_dev',
  'PG_CONNECTION_STRING: postgres://rocketflare:rocketflare_pass@postgres-dev:5432/rocketflare_dev',
  'POSTGRES_USER: rocketflare',
  'pg_isready -U rocketflare -d rocketflare_dev',
  'rocketflare_app rocketflare_test rocketflare_ab12cd34',
  'rocketflare-agent-run-staging rocketflare-jobs rocketflare-files-staging rocketflare-light rocketflare-dark',
  'APP_NAME=Rocketflare Test <title>Rocketflare</title>',
  'name = "rocketflare" bin rocketflare, cfld.name rocketflare; container rocketflare-dev-postgres',
  'https://github.com/rocketflare-dev/rocketflare.git stays',
].join('\n')

describe('applyReplacements', () => {
  it('gives every Postgres URL in the dev compose file the owner a hyphenated slug can log in as', () => {
    const compose = readFileSync(
      path.resolve(__dirname, '../../../../apps/web/docker-compose.dev.yml'),
      'utf8'
    )
    const { text } = applyReplacements(compose, deriveNames('my-app'))
    const users = [...text.matchAll(/postgres(?:ql)?:\/\/([^:@/\s]+)[:@]/g)].map(m => m[1])
    expect(users.length).toBeGreaterThan(0)
    // POSTGRES_USER is the owner; every connection string logs in as it (db-roles.ts refuses `my-app`).
    expect(text).toContain('POSTGRES_USER: my_app')
    expect(new Set(users)).toEqual(new Set(['my_app']))
  })

  it('renames every class for a hyphenated slug without partial-form mismatches', () => {
    const names = deriveNames('my-app')
    const { text, counts, preserved } = applyReplacements(SAMPLE, names)
    expect(text).toBe(
      [
        'import { x } from "@rocketflare/shared/ai/config" // @my-app/web',
        "MY_APP_API_KEY=… MY_APP_URL=… ENV_PREFIX = 'MY_APP'",
        "~/.my-app/config.json and CONFIG_DIR_NAME = '.my-app' and $HOME/.my-app",
        'noreply@my-app.example.com app.my-app.example.com staging.my-app.example.com admin@my-app.example.com',
        'postgresql://my_app:my_app_pass@localhost:5432/my_app_dev',
        'PG_CONNECTION_STRING: postgres://my_app:my_app_pass@postgres-dev:5432/my_app_dev',
        'POSTGRES_USER: my_app',
        'pg_isready -U my_app -d my_app_dev',
        'rocketflare_app my_app_test my_app_ab12cd34',
        'my-app-agent-run-staging my-app-jobs my-app-files-staging rocketflare-light rocketflare-dark',
        'APP_NAME=My App Test <title>My App</title>',
        'name = "my-app" bin my-app, cfld.name my-app; container my-app-dev-postgres',
        'https://github.com/rocketflare-dev/rocketflare.git stays',
      ].join('\n')
    )
    // The classic mismatches: scope/env must not pick up the hyphenated or snake forms.
    expect(text).not.toMatch(/my-app_|@my_app\/|MY-APP|my_app-|\.my_app\b/)
    expect(text).toContain('-staging')
    // The repository URL, the two themes, the contracts package's scope and the RLS role.
    expect(preserved).toBe(5)
    expect(counts).toEqual({
      scope: 1,
      env: 3,
      domain: 4,
      cfgdir: 3,
      dbuser: 4,
      snake: 7,
      kebab: 4,
      display: 2,
      bare: 3,
    })
  })

  it('collapses every class to the same word for a single-word slug', () => {
    const { text } = applyReplacements(SAMPLE, deriveNames('acme', 'Acme Ops'))
    expect(text).toContain('@rocketflare/shared')
    expect(text).toContain('@acme/web')
    expect(text).toContain('ACME_API_KEY')
    expect(text).toContain('~/.acme/config.json')
    expect(text).toContain('noreply@acme.example.com')
    expect(text).toContain('postgresql://acme:acme_pass@localhost:5432/acme_dev')
    expect(text).toContain('rocketflare_app acme_test')
    expect(text).toContain('acme-agent-run-staging')
    expect(text).toContain('APP_NAME=Acme Ops Test')
    expect(
      text
        .replace(KIT.preservedPattern, '')
        .replace(/rocketflare-(light|dark)|@rocketflare\/shared|rocketflare_app/g, '')
    ).not.toMatch(/[Rr]ocketflare/)
  })

  /**
   * #37: anything in the `rocketflare-dev` org is upstream — the kit, its plugin repositories, the
   * mirrored neon-proxy image, the reusable plugin CI — and a renamed app still pulls it from
   * there. Only `github.com/rocketflare-dev/rocketflare` used to be preserved, so the rest became
   * `acme-dev/…`, an org that does not exist, and the neon test run could not pull its image.
   */
  /**
   * #146: a document that talks about the kit in its own names (ADAPTING.md §0–§1, the copy and
   * the rename themselves) beside parts about the app keeps the former between markers.
   */
  it('leaves a rename:off block as it is, markers included, and renames around it', () => {
    const input = [
      'The app is rocketflare.',
      RENAME_OFF,
      '`@rocketflare/web` → `@<slug>/web`, `ROCKETFLARE` → `<UPPER>`, Rocketflare',
      RENAME_ON,
      'Run rocketflare status.',
      RENAME_OFF,
      'an unclosed block runs to the end: rocketflare',
    ].join('\n')
    const { text, counts } = applyReplacements(input, deriveNames('acme'))
    expect(text.split('\n')).toEqual([
      'The app is acme.',
      RENAME_OFF,
      '`@rocketflare/web` → `@<slug>/web`, `ROCKETFLARE` → `<UPPER>`, Rocketflare',
      RENAME_ON,
      'Run acme status.',
      RENAME_OFF,
      'an unclosed block runs to the end: rocketflare',
    ])
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(2)
  })

  it('keeps ADAPTING.md §0–§1 in the kit’s names and renames §2 onwards', () => {
    const text = readFileSync(
      path.resolve(__dirname, '../../../../.claude/skills/rf-adapt/adapting.md'),
      'utf8'
    )
    // One block, so a marker quoted in the prose cannot end it early.
    expect(text.split(RENAME_OFF)).toHaveLength(2)
    expect(text.split(RENAME_ON)).toHaveLength(2)
    const off = text.indexOf(RENAME_OFF)
    const on = text.indexOf(RENAME_ON)
    expect(off).toBeGreaterThan(0)
    expect(text.indexOf('## 0. ')).toBeGreaterThan(off)
    expect(text.indexOf('## 1. ')).toBeLessThan(on)
    expect(text.indexOf('## 2. ')).toBeGreaterThan(on)
    const renamed = applyReplacements(text, deriveNames('acme')).text
    expect(renamed.slice(off, renamed.indexOf(RENAME_ON) + RENAME_ON.length)).toBe(
      text.slice(off, on + RENAME_ON.length)
    )
    // §1's token table still names the kit's scope.
    expect(renamed).toContain('`@rocketflare/web`, `@rocketflare/cli`')
  })

  /**
   * #204: names an outside system owns (an issue tracker's workspace, an MCP server) are rewritten
   * like any other match, and listed for a person to check (careful row l).
   */
  it('lists what looks like an outside system’s name, and nothing of the kit’s own', () => {
    const input = [
      'tracked in https://linear.app/rocketflare/issue/X-1 and https://linear.app/my-rocketflare-app/view/1',
      'the `linear-rocketflare` MCP server, tools mcp__linear-rocketflare__list_issues',
      'kit: https://github.com/rocketflare-dev/rocketflare, https://rocketflare.dev/plugins,',
      'the app at https://staging.rocketflare.example.com/x, rocketflare-dev-postgres, @rocketflare/web',
      RENAME_OFF,
      'https://linear.app/rocketflare/issue/X-2 stays as it is',
      RENAME_ON,
    ].join('\n')
    expect(outsideNameHits(input, deriveNames('acme'))).toEqual([
      'https://linear.app/rocketflare/issue/X-1',
      'https://linear.app/my-rocketflare-app/view/1',
      'linear-rocketflare',
      'mcp__linear-rocketflare__list_issues',
    ])
  })

  it('finds no outside name in the kit’s own tree, so a fresh copy lists only what the app wrote', () => {
    const repoRoot = path.resolve(__dirname, '../../../..')
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
      .split('\0')
      .filter(f => f.length > 0 && !isExcluded(f))
    const names = deriveNames('acme')
    const hits = files.flatMap(f => {
      const full = path.join(repoRoot, f)
      if (!existsSync(full)) return []
      const buffer = readFileSync(full)
      if (isBinary(buffer)) return []
      return outsideNameHits(buffer.toString('utf8'), names).map(h => `${f}: ${h}`)
    })
    expect(hits).toEqual([])
  })

  it('never rewrites the rocketflare-dev org or its repositories, but still moves container names', () => {
    const input = [
      'image: ghcr.io/rocketflare-dev/local-neon-proxy@sha256:abc',
      'uses: rocketflare-dev/rocketflare/.github/workflows/plugin-ci.yml@main',
      'repo=rocketflare-dev/rocketflare-plugins;',
      'see rocketflare-dev/rocketflare-plugin-analytics.git@1.0.2',
      'mirrored to `ghcr.io/rocketflare-dev` and rebuilt',
      'https://raw.githubusercontent.com/rocketflare-dev/rocketflare/0.10.0/CHANGELOG.md',
      'container_name: rocketflare-dev-postgres, volume rocketflare-dev-data',
    ].join('\n')
    const { text, preserved } = applyReplacements(input, deriveNames('acme'))
    expect(text).toBe(
      input
        .replace('rocketflare-dev-postgres', 'acme-dev-postgres')
        .replace('rocketflare-dev-data', 'acme-dev-data')
    )
    expect(preserved).toBe(6)
  })

  it('leaves no <slug>-dev/ reference anywhere in the renamed tree', () => {
    const repoRoot = path.resolve(__dirname, '../../../..')
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
      .split('\0')
      .filter(f => f.length > 0 && !isExcluded(f))
    const names = deriveNames('acme')
    const offenders = files.filter(f => {
      const full = path.join(repoRoot, f)
      if (!existsSync(full)) return false
      const buffer = readFileSync(full)
      if (isBinary(buffer)) return false
      return /acme-dev\/|ghcr\.io\/acme\b/.test(
        applyReplacements(buffer.toString('utf8'), names).text
      )
    })
    expect(offenders).toEqual([])
  })

  /**
   * The three filenames that keep the KIT's name in a renamed app. `.rocketflare.json` describes
   * the kit and is deliberately never renamed (D27); its sidecar follows it; and
   * `rocketflare-plugin.json` is the same in every plugin repository in the world (D31). Rewritten,
   * a copy renamed to `acme` looked for `.acme.json` and every `pnpm plugin` command died against a
   * file sitting in its root, `.gitignore` stopped ignoring the sidecar, and the app could never
   * install any plugin. They are preserved LONGEST FIRST, or `.rocketflare.json` would claim the
   * head of `.rocketflare.local.json` and leave `.local.json` behind for the domain class.
   */
  it('never rewrites the filenames that name the kit on purpose', () => {
    const names = deriveNames('acme', 'Acme')
    const input = [
      'Provenance lives in `.rocketflare.json`, and `pnpm plugin` reads it.', // prose
      '.rocketflare.local.json', // a .gitignore line, alone on it
      'kit:verify reads .rocketflare.lock.json', // the lock file
      'node_modules/', // its neighbour, untouched either way
      "export const MANIFEST_FILE = '.rocketflare.json'", // a JS string
      "if (!source.has('rocketflare-plugin.json')) stop(5)", // and the plugin manifest
      'but rocketflare-web and @rocketflare/web still move', // …while everything else does
    ].join('\n')
    const { text, preserved } = applyReplacements(input, names)
    expect(text).toContain('`.rocketflare.json`')
    expect(text.split('\n')[1]).toBe('.rocketflare.local.json')
    expect(text).toContain('reads .rocketflare.lock.json')
    expect(text).toContain("MANIFEST_FILE = '.rocketflare.json'")
    expect(text).toContain("source.has('rocketflare-plugin.json')")
    expect(text).toContain('acme-web and @acme/web still move')
    expect(text).not.toMatch(/\.acme\.json|acme-plugin\.json|acme\.example\.com\.json|\.acme\.lock/)
    expect(preserved).toBe(5)
  })

  /**
   * The theme names are the kit's in every app (`THEMES`, `packages/kit-testkit/checks/config/theme-agreement.test.ts`).
   * Rewritten, a copy's stylesheets and toggle said `acme-light` while the kit's own UI and the
   * plugins said `rocketflare-light`. Only the whole name is kept: a longer kebab name moves.
   */
  it('keeps the two theme names in every shape they are written, and only those', () => {
    const input = [
      '@plugin "daisyui/theme" { name: "rocketflare-light"; default: true; }',
      '[data-theme="rocketflare-dark"] { --surface-app: #000; }',
      '<html lang="en" data-theme="rocketflare-light">',
      "export const THEMES = ['rocketflare-light', 'rocketflare-dark'] as const",
      ":root[data-theme='rocketflare-dark'] .x {}",
      'rocketflare-lightbox rocketflare-dark-mode rocketflare-light_x rocketflare-jobs',
    ].join('\n')
    const { text, preserved, counts } = applyReplacements(input, deriveNames('acme', 'Acme'))
    expect(text.split('\n')).toEqual([
      '@plugin "daisyui/theme" { name: "rocketflare-light"; default: true; }',
      '[data-theme="rocketflare-dark"] { --surface-app: #000; }',
      '<html lang="en" data-theme="rocketflare-light">',
      "export const THEMES = ['rocketflare-light', 'rocketflare-dark'] as const",
      ":root[data-theme='rocketflare-dark'] .x {}",
      'acme-lightbox acme-dark-mode acme-light_x acme-jobs',
    ])
    expect(KIT.fixed.slice(0, 2)).toEqual(['rocketflare-light', 'rocketflare-dark'])
    expect(preserved).toBe(6)
    expect(counts.kebab).toBe(4)
  })

  it('keeps the kit’s attribute namespace, and nothing else that starts with its name and a dot', () => {
    const input = [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
      "attrs['rocketflare.tenant_id'] = 1; out[`rocketflare.${key}`] = v",
      "Symbol.for('rocketflare.publicUnit') rocketflare.feedback.rating",
      'admin@rocketflare.local https://app.rocketflare.dev ~/.rocketflare/config.json',
      'repo https://example.com/x/rocketflare.git; admin@rocketflare.example',
      "KIT_NAME = 'rocketflare' then 'rocketflare'",
    ].join('\n')
    const { text } = applyReplacements(input, deriveNames('my-app', 'My App', { domain: 'x.io' }))
    expect(text.split('\n')).toEqual([
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
      "attrs['rocketflare.tenant_id'] = 1; out[`rocketflare.${key}`] = v",
      "Symbol.for('rocketflare.publicUnit') rocketflare.feedback.rating",
      'admin@x.io https://app.x.io ~/.my-app/config.json',
      'repo https://example.com/x/my-app.git; admin@my-app.example',
      "KIT_NAME = 'rocketflare' then 'my-app'",
    ])
  })

  it('keeps the scope of every sealed package, a plugin package included, and moves the app’s own', () => {
    const input =
      "'@rocketflare/kit-core/x' '@rocketflare/plugin-orders/ui' '@rocketflare/shared/errors' '@rocketflare/web' '@rocketflare/plugins'"
    const { text } = applyReplacements(input, deriveNames('my-app', 'My App'))
    expect(text).toBe(
      "'@rocketflare/kit-core/x' '@rocketflare/plugin-orders/ui' '@rocketflare/shared/errors' '@my-app/web' '@my-app/plugins'"
    )
  })

  it('never rewrites the published plugin catalogue page, while the app domain still moves', () => {
    const input = 'Browse https://rocketflare.dev/plugins; the app is https://app.rocketflare.dev'
    const { text } = applyReplacements(input, deriveNames('acme', 'Acme'))
    expect(text).toContain('https://rocketflare.dev/plugins;')
    expect(text).not.toContain('https://app.rocketflare.dev')
  })

  it('keeps every page of the kit website, and moves every address that is the app’s', () => {
    const input = [
      'curl -fsSL https://rocketflare.dev/install.sh | bash',
      'is at [rocketflare.dev/security](https://rocketflare.dev/security/) and its',
      '[track record](https://rocketflare.dev/security/track-record/).',
      "export const PLUGIN_CATALOGUE_URL = 'https://rocketflare.dev/plugins'",
      "updating rocketflare.dev's changelog",
      'APP_URL=https://app.rocketflare.dev STAGING=https://staging.rocketflare.dev',
      'from noreply@rocketflare.dev, report to security@rocketflare.dev, admin@rocketflare.local',
    ].join('\n')
    const { text } = applyReplacements(input, deriveNames('acme', 'Acme'))
    const lines = text.split('\n')
    expect(lines.slice(0, 5)).toEqual(input.split('\n').slice(0, 5))
    expect(lines[5]).toBe(
      'APP_URL=https://app.acme.example.com STAGING=https://staging.acme.example.com'
    )
    expect(lines[6]).toBe(
      'from noreply@acme.example.com, report to security@acme.example.com, admin@acme.example.com'
    )
  })

  it('keeps every kit-website link the tree ships, in every file the rename translates', () => {
    const root = path.resolve(__dirname, '../../../..')
    const manifest = JSON.parse(readFileSync(path.join(root, '.rocketflare.json'), 'utf8'))
    const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .filter(f => f && !isExcluded(f) && !matchesAny(f, kitOnlyGlobs(manifest)))
    const names = deriveNames('acme', 'Acme')
    let links = 0
    for (const f of files) {
      let text: string
      try {
        text = readFileSync(path.join(root, f), 'utf8')
      } catch {
        continue
      }
      const site = text.match(/(?<![\w.@-])rocketflare\.dev[\w/.#-]*/g) ?? []
      if (site.length === 0) continue
      const renamed = applyReplacements(text, names).text
      for (const link of site) {
        links += 1
        expect(renamed, `${f}: ${link}`).toContain(link)
      }
      expect(renamed, f).not.toMatch(/(?<![\w.@-])acme\.example\.com\/(plugins|install|security)/)
    }
    // Vacuous if the tree had none: the catalogue page alone is named in several files.
    expect(links).toBeGreaterThan(3)
  })

  it('applies the classes longest-first: the env class takes the bare ENV_PREFIX too', () => {
    const { text, counts } = applyReplacements("'ROCKETFLARE' ROCKETFLARE_X", deriveNames('a-b'))
    expect(text).toBe("'A_B' A_B_X")
    expect(counts.env).toBe(2)
    expect(counts.bare).toBe(0)
  })

  it('keeps the domain ahead of the config-dir class (app.rocketflare.dev is not a config dir)', () => {
    const { text, counts } = applyReplacements('https://app.rocketflare.dev', deriveNames('a-b'))
    expect(text).toBe('https://app.a-b.example.com')
    expect(counts.cfgdir).toBe(0)
  })

  it('returns the identical string and zero counts when nothing matches', () => {
    const input = 'nothing to see here'
    const result = applyReplacements(input, deriveNames('acme'))
    expect(result.text).toBe(input)
    expect(result.total).toBe(0)
  })

  it('table columns are the class ids in application order', () => {
    expect(CLASS_IDS).toEqual([
      'scope',
      'env',
      'domain',
      'cfgdir',
      'dbuser',
      'snake',
      'kebab',
      'display',
      'bare',
    ])
  })
})

describe('exclusions', () => {
  it('lists the files that must survive the pass', () => {
    for (const p of [
      'pnpm-lock.yaml',
      'LICENSE',
      'CODE_OF_CONDUCT.md',
      'SECURITY.md',
      'CONTRIBUTING.md',
      'apps/web/src/ui/public/logo.svg',
      'apps/web/src/ui/public/favicon.svg',
      'packages/kit-tools/bin/rename.mjs',
      'packages/kit-tools/src/setup/internal/rename-lib.mjs',
      'packages/kit-tools/src/setup/internal/rename-lib.d.mts',
      '.claude/skills/rf-adapt/SKILL.md',
      '.claude/skills/rf-adapt/checklist.md',
      '.rocketflare.json',
    ]) {
      expect(EXCLUDED_PATHS, p).toContain(p)
      expect(isExcluded(p), p).toBe(true)
    }
    // The kit's own tests, this file among them, by prefix — the rename deletes them anyway.
    expect(isExcluded('apps/web/tests/kit-only/rename-lib.test.ts')).toBe(true)
    // Licence files anywhere: a commercial plugin's own LICENSE travels into the app and must
    // keep its licensor's name. Source files that merely look similar are still translated.
    for (const p of [
      'apps/web/src/plugins/sso/LICENSE',
      'LICENSES/kit-MIT.txt',
      'packages/x/LICENCE.md',
      'NOTICE',
      'apps/web/LICENSE-MIT',
    ])
      expect(isExcluded(p), p).toBe(true)
    for (const p of ['apps/web/src/ui/components/Notice.tsx', 'apps/web/src/api/license.ts'])
      expect(isExcluded(p), p).toBe(false)
    for (const d of ['node_modules', 'dist', '.git', '.wrangler'])
      expect(EXCLUDED_DIRS).toContain(d)
    expect(isExcluded('apps/web/node_modules/x/package.json')).toBe(true)
    expect(isExcluded('apps/web/dist/ui/index.html')).toBe(true)
    expect(isExcluded('apps/web/migrations/0000_cute_violations.sql')).toBe(false)
    expect(isExcluded('apps/web/migrations/meta/0000_snapshot.json')).toBe(false)
    expect(isExcluded('apps/web/wrangler.staging.toml')).toBe(false)
    // #204: the app's own design, written by /rf-design before the rename in the app's names.
    expect(isExcluded('docs/design/01-destination.md')).toBe(true)
    expect(isExcluded('docs/design/design.json')).toBe(true)
    expect(isExcluded('docs/design/html/index.html')).toBe(true)
    expect(isExcluded('docs/designs.md')).toBe(false)
  })

  it('spots a binary by a NUL byte in the head', () => {
    expect(isBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00]))).toBe(true)
    expect(isBinary(new TextEncoder().encode('plain text\n'))).toBe(false)
  })
})

describe('runtime names (row a)', () => {
  it('reads the CLI entry’s names literal, and nothing from a file without one', () => {
    const cli =
      'const NAMES: CliNames = {\n' +
      "  bin: 'acme',\n  envPrefix: 'ACME',\n  configDir: '.acme',\n  apiKeyPrefix: 'acme_',\n}\n"
    expect(readCliNames(cli)).toEqual({
      bin: 'acme',
      envPrefix: 'ACME',
      configDir: '.acme',
      apiKeyPrefix: 'acme_',
    })
    expect(readCliNames('const OTHER = {}')).toBeNull()
    expect(readCliNames("const NAMES = { bin: 'acme' }")).toBeNull()
    expect(cliNameMismatches(cli, deriveNames('acme'))).toEqual([])
    expect(cliNameMismatches(cli, deriveNames('acme-ops'))).toEqual([
      { field: 'bin', got: 'acme', want: 'acme-ops' },
      { field: 'envPrefix', got: 'ACME', want: 'ACME_OPS' },
      { field: 'configDir', got: '.acme', want: '.acme-ops' },
      { field: 'apiKeyPrefix', got: 'acme_', want: 'acme_ops_' },
    ])
  })

  it('the real CLI entry renames to the slug, UPPER, .slug and <snake>_, hyphenated or not', () => {
    const root = path.resolve(__dirname, '../../../..')
    const cli = readFileSync(path.join(root, CLI_TS), 'utf8')
    expect(readCliNames(cli)).toEqual({
      bin: KIT.slug,
      envPrefix: KIT.slug.toUpperCase(),
      configDir: `.${KIT.slug}`,
      apiKeyPrefix: `${KIT.slug}_`,
    })
    for (const slug of ['acme', 'my-app', 'northwind-traders']) {
      const names = deriveNames(slug)
      expect(cliNameMismatches(applyReplacements(cli, names).text, names), slug).toEqual([])
    }
    expect(cliNamesFor(deriveNames('my-app'))).toEqual({
      bin: 'my-app',
      envPrefix: 'MY_APP',
      configDir: '.my-app',
      apiKeyPrefix: 'my_app_',
    })
  })
})

describe('colour (row e)', () => {
  const repo = path.resolve(__dirname, '../../../..')
  const read = (rel: string) => readFileSync(path.join(repo, rel), 'utf8')
  const files = () => ({
    tokensCss: read('apps/web/src/shared/theme-tokens.css'),
    themeCss: read('apps/web/src/ui/theme.css'),
    html: read('apps/web/src/ui/index.html'),
  })

  it("turns the palette to the colour's hue, keeping lightness, the flare and the state colours", () => {
    const before = files()
    const kitHue = brandHue(`${before.tokensCss}\n${before.themeCss}`) as number
    const kitTokens = themeTokens(`${before.tokensCss}\n${before.themeCss}`).light.tokens
    const lc = (token: string) => {
      const [, l, c, h] = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(kitTokens[token]) ?? []
      return { l: l.replace('.', '\\.'), c: c.replace('.', '\\.'), h: Number(h) }
    }
    const r = applyColour(before, '#b91c1c')
    expect(r.from).toBe(kitHue)
    expect(r.to).toBeCloseTo(27.5, 0)
    expect(r.cssReplacements).toBeGreaterThan(50)
    // The kit's primary keeps its lightness and chroma at the new hue.
    const primary = lc('--color-primary')
    expect(r.tokensCss).toMatch(
      new RegExp(`--color-primary: oklch\\(${primary.l} ${primary.c} 27\\.\\d+\\);`)
    )
    expect(r.tokensCss).not.toContain(`--color-primary: ${kitTokens['--color-primary']};`)
    // The accent keeps its offset from the brand hue.
    const accent = lc('--color-accent')
    const accentHue = (((accent.h - kitHue + r.to) % 360) + 360) % 360
    expect(r.tokensCss).toMatch(
      new RegExp(
        `--color-accent: oklch\\(${accent.l} ${accent.c} ${Math.floor(accentHue)}\\.\\d+\\);`
      )
    )
    // The flare and the hex state colours are their own.
    expect(r.themeCss).toContain(`--flare: ${kitTokens['--flare']};`)
    expect(r.tokensCss).toContain('--color-error: #be123c;')
    // Comments are not rewritten: the header still documents the kit's own hue.
    const header =
      before.themeCss.match(/\/\*[\s\S]*?\*\//g)?.find(c => c.includes('REBRANDING')) ?? ''
    expect(header).toContain(`oklch(L C ${kitHue})`)
    expect(r.themeCss).toContain(header)
    expect(r.primary).toMatch(/^#[0-9a-f]{6}$/)
    expect(r.html).toContain(`<meta name="theme-color" content="${r.primary}"`)
    expect(r.htmlReplaced).toBe(true)
    // Turning back to the kit's hue restores the kit's files byte for byte.
    const back = applyColour(
      { tokensCss: r.tokensCss, themeCss: r.themeCss, html: r.html },
      String(kitHue)
    )
    expect(back.tokensCss).toBe(before.tokensCss)
    expect(back.themeCss).toBe(before.themeCss)
  })

  it('takes a hue in degrees, refuses a grey, and keeps the hex helper', () => {
    expect(applyColour(files(), '145').to).toBe(145)
    expect(() => applyColour(files(), '#777777')).toThrow(/grey/)
    expect(colourProblem('oklch(0.6 0.15 30)')).toBeNull()
    expect(colourProblem('400')).toMatch(/0–360/)
    expect(hexToRgb('#ffffff')).toBe('255, 255, 255')
  })
})

describe('the sign-in tagline (row f)', () => {
  const toml = `name = "inn"

[vars]
APP_NAME = "Inn"
# APP_TAGLINE = "a commented example"
APP_TAGLINE = "Your team's work, in one place."   # the type-only sign-in panel
LOGIN_PANEL_ART = "rocket"
`
  it("reads design.json's app.tagline: one trimmed line, or nothing", () => {
    expect(designTagline({ app: { tagline: '  Rooms, guests, done.  ' } })).toBe(
      'Rooms, guests, done.'
    )
    expect(designTagline({ app: { name: 'x' } })).toBeNull()
    expect(designTagline({ app: { tagline: 'two\nlines' } })).toBeNull()
    expect(designTagline(null)).toBeNull()
  })

  it('sets APP_TAGLINE in a toml as a TOML string, leaving its comment and neighbours', () => {
    expect(applyTagline(toml, 'Rooms, guests, done.')).toBe(
      toml.replace(`"Your team's work, in one place."`, '"Rooms, guests, done."')
    )
    expect(applyTagline(toml, 'The "front desk" ledger \\ more')).toContain(
      'APP_TAGLINE = "The \\"front desk\\" ledger \\\\ more"   # the type-only sign-in panel'
    )
    expect(applyTagline(toml, 'costs $1 & more')).toContain('APP_TAGLINE = "costs $1 & more"')
  })

  it('answers null for a toml that declares no APP_TAGLINE', () => {
    expect(applyTagline('[vars]\nAPP_NAME = "Inn"\n# APP_TAGLINE = "x"\n', 'x')).toBeNull()
  })
})

describe('applyBrand', () => {
  const kitBrand = readFileSync(path.join(path.resolve(__dirname, '../../../..'), BRAND_TS), 'utf8')
  const FIELD =
    /^\s*(slug|name|tagline|devAccountDomain): ('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/gm
  /** The four values as the module declares them. */
  const valuesOf = (source: string) =>
    Object.fromEntries(
      [...source.matchAll(FIELD)].map(m => [
        m[1],
        m[2]?.startsWith('"') ? JSON.parse(m[2]) : m[2]?.slice(1, -1),
      ])
    )
  const strip = (t: string) =>
    t.replace(/^(\s*(?:slug|name|tagline|devAccountDomain): ).*$/gm, '$1')

  it("reads the kit's brand file: the kit's slug, name, tagline and dev-account domain", () => {
    expect(valuesOf(kitBrand)).toEqual({
      slug: KIT.slug,
      name: KIT.display,
      tagline: "Your team's work, its knowledge and its agents, in one place.",
      devAccountDomain: 'rocketflare.local',
    })
  })

  it('writes the names it is given, keeping everything else in the file', () => {
    const names = deriveNames('front-desk', 'Front Desk', { domain: 'frontdesk.example.com' })
    const { source, missing } = applyBrand(kitBrand, {
      slug: names.slug,
      name: names.display,
      tagline: 'Rooms, guests, done.',
      devAccountDomain: names.domain,
    })
    expect(missing).toEqual([])
    expect(valuesOf(source)).toEqual({
      slug: names.slug,
      name: 'Front Desk',
      tagline: 'Rooms, guests, done.',
      devAccountDomain: 'frontdesk.example.com',
    })
    expect(strip(source)).toBe(strip(kitBrand))
  })

  it("quotes a value holding a ' with double quotes, and leaves an undefined field alone", () => {
    const { source } = applyBrand(kitBrand, { name: "Bob's Inn", tagline: undefined })
    expect(source).toContain(`name: "Bob's Inn",`)
    expect(valuesOf(source).tagline).toBe(valuesOf(kitBrand).tagline)
  })

  it('names a field the file does not declare', () => {
    const source = "export const BRAND = { name: 'X' }\n"
    expect(applyBrand(source, { devAccountDomain: 'a.io' })).toEqual({
      source,
      missing: ['devAccountDomain'],
    })
  })
})

describe('parseArgs', () => {
  it('parses flags, options and the two positionals', () => {
    expect(
      parseArgs(['--dry-run', '--domain', 'acme.io', '--colour', '#112233', 'acme', 'Acme Ops'])
    ).toEqual({
      dryRun: true,
      force: false,
      skipInstall: false,
      verbose: false,
      domain: 'acme.io',
      colour: '#112233',
      slug: 'acme',
      display: 'Acme Ops',
    })
  })

  it('reports usage problems instead of throwing', () => {
    expect(parseArgs([])).toEqual({ error: 'a slug is required' })
    expect(parseArgs(['--bogus', 'acme'])).toEqual({ error: 'unknown option --bogus' })
    expect(parseArgs(['--domain'])).toEqual({ error: '--domain needs a value' })
    expect(parseArgs(['rocketflare'])).toMatchObject({ error: expect.stringMatching(/kit's own/) })
    expect(parseArgs(['acme', 'A', 'extra'])).toMatchObject({
      error: expect.stringMatching(/extra/),
    })
    expect(parseArgs(['--colour', 'red', 'acme'])).toMatchObject({
      error: expect.stringMatching(/hex/),
    })
    expect(parseArgs(['--colour', '145', 'acme'])).toMatchObject({ colour: '145', slug: 'acme' })
    expect(parseArgs(['--help'])).toEqual({ help: true })
  })
})

describe('appDescription', () => {
  const root = readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8')

  it('describes the copy instead of the kit, and moves no other line', () => {
    const out = appDescription(root, 'Tidewater "Works"')
    expect(JSON.parse(out ?? '{}').description).toMatch(/^Tidewater "Works" — pnpm workspace: /)
    expect(out).not.toMatch(/agentic business applications/)
    const rest = (text: string) => text.split('\n').filter(l => !/^\s*"description"/.test(l))
    expect(rest(out ?? '')).toEqual(rest(root))
  })

  it("leaves an app's own description alone", () => {
    const own = root.replace(/("description"\s*:\s*")[^"]*/, '$1Rota for practices')
    expect(appDescription(own, 'Tidewater Works')).toBeNull()
  })
})

describe('restartAppVersion', () => {
  const root = readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8')
  const kitVersion = JSON.parse(root).version as string

  it("restarts the kit's own root package.json at 0.1.0 and empties the changelog", () => {
    const out = restartAppVersion(root, kitVersion)
    expect(out).not.toBeNull()
    expect(out?.from).toBe(kitVersion)
    expect(JSON.parse(out?.packageJson ?? '{}').version).toBe('0.1.0')
    // Only the version moved: every other line is byte-for-byte the kit's.
    const before = root.split('\n').filter(l => !/^\s*"version"/.test(l))
    const after = (out?.packageJson ?? '').split('\n').filter(l => !/^\s*"version"/.test(l))
    expect(after).toEqual(before)
    expect(out?.changelog).toMatch(/^# Changelog\n/)
    expect(out?.changelog).toMatch(/## Unreleased\n$/)
    expect(out?.changelog).not.toMatch(/## \d+\.\d+\.\d+/)
  })

  it("leaves an app's own numbering alone", () => {
    const own = root.replace(/("version"\s*:\s*")[^"]*/, '$12.3.4')
    expect(restartAppVersion(own, kitVersion)).toBeNull()
  })

  it('does nothing without a kit version to compare against', () => {
    expect(restartAppVersion(root, null)).toBeNull()
    expect(restartAppVersion('{"name":"x"}', kitVersion)).toBeNull()
  })

  it('rewrites the top-level version, never a nested one', () => {
    const pkg = `{\n  "name": "x",\n  "version": "1.0.0",\n  "engines": { "version": "1.0.0" }\n}\n`
    const out = restartAppVersion(pkg, '1.0.0')
    expect(JSON.parse(out?.packageJson ?? '{}')).toEqual({
      name: 'x',
      version: '0.1.0',
      engines: { version: '1.0.0' },
    })
  })
})

/**
 * The security audit ships in every copy (`/rf-security`), so the rename must leave it working:
 * the runs root, the guard hook's marker and the sandbox all name one directory, the sandbox image
 * has one name, the hook survives the kit-only strip, and the vendored upstream skill stays byte
 * for byte (its hashes are recorded in `upstream/VENDOR.md`). The sandbox script is in a sealed
 * package, which the rename never touches, so the runs root and the image keep the kit's names in
 * every file that names them.
 */
describe('rf-security after a rename', () => {
  const root = path.resolve(__dirname, '../../../..')
  const names = deriveNames('my-app')
  const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8')
  const renamed = (rel: string) => applyReplacements(read(rel), names).text
  const SKILL = '.claude/skills/rf-security'
  const manifest = JSON.parse(readFileSync(path.join(root, '.rocketflare.json'), 'utf8'))

  it('is not kit-only and is renamed, not excluded', () => {
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\n')
      .filter(f => f.startsWith(`${SKILL}/`))
    expect(files.length).toBeGreaterThan(5)
    expect(isExcluded('packages/kit-tools/bin/security-sandbox.mjs')).toBe(true)
    for (const f of files) {
      expect(matchesAny(f, kitOnlyGlobs(manifest)), f).toBe(false)
      // The vendored upstream's LICENSE is a third party's legal text: never renamed.
      expect(isExcluded(f), f).toBe(isLicenceFile(f))
    }
    expect(files).toContain(`${SKILL}/upstream/LICENSE`)
  })

  it('names the kit’s runs root everywhere, as the sealed sandbox script does', () => {
    for (const rel of [`${SKILL}/tools/lib.mjs`, `${SKILL}/tools/guard-hook.mjs`]) {
      expect(renamed(rel), rel).toContain("'.rocketflare', 'security-runs'")
    }
    expect(read('packages/kit-tools/bin/security-sandbox.mjs')).toContain(
      "'.rocketflare', 'security-runs'"
    )
    const settings = renamed('.claude/settings.json')
    expect(settings).toContain('$HOME/.rocketflare/security-runs/.active')
    // The secret-path rule follows the CLI's renamed config directory.
    expect(renamed(`${SKILL}/tools/guard-hook.mjs`)).toContain('\\.my-app\\/config\\.json')
  })

  it('keeps the build map’s folders, which pnpm map names, in the app’s .gitignore', () => {
    const ignore = renamed('.gitignore')
    expect(ignore).toContain('.rocketflare/build/')
    expect(ignore).toContain('.rocketflare/builds/')
    expect(renamed('.claude/settings.json')).toContain('.rocketflare/build/state.json')
  })

  it('keeps one sandbox image name across the runner, the sandbox script and compose', () => {
    expect(renamed(`${SKILL}/tools/audit.mjs`)).toContain("'rocketflare-security-sandbox'")
    expect(read('packages/kit-tools/bin/security-sandbox.mjs')).toContain(
      "'rocketflare-security-sandbox'"
    )
    expect(renamed('apps/web/docker-compose.security.yml')).toContain(
      'image: rocketflare-security-sandbox'
    )
    expect(renamed('apps/web/docker-compose.security.yml')).toContain('POSTGRES_DB: my_app_test')
  })

  it('keeps the guard hook when the kit-only hooks are stripped', () => {
    const { text } = stripKitOnlyHooks(renamed('.claude/settings.json'), kitOnlyGlobs(manifest))
    expect(text).toContain('.claude/skills/rf-security/tools/guard-hook.mjs')
  })

  it('leaves the vendored upstream skill untouched', () => {
    const dir = path.join(root, SKILL, 'upstream')
    for (const name of readdirSync(dir)) {
      if (name === 'VENDOR.md') continue
      const out = applyReplacements(readFileSync(path.join(dir, name), 'utf8'), names)
      expect(out.total, name).toBe(0)
    }
  })
})

describe('rename --lock (wrote the lock up to 1.5)', () => {
  it('is accepted for older scripts, says there is no lock, and writes nothing', () => {
    const root = path.resolve(import.meta.dirname, '../../../..')
    const status = () =>
      execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
    const before = status()
    const out = execFileSync(process.execPath, ['packages/kit-tools/bin/rename.mjs', '--lock'], {
      cwd: root,
      encoding: 'utf8',
    })
    expect(out).toContain('--lock: nothing to write')
    expect(existsSync(path.join(root, '.rocketflare.lock.json'))).toBe(false)
    expect(status()).toBe(before)
  })
})
