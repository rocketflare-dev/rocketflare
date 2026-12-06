/**
 * The brand's reach over the default look (`packages/kit-tools/src/design/brand.mjs`): one hue turning the whole
 * palette (`applyHue`, behind brand.css `--brand-hue` and the rename's `--colour`), the shape,
 * depth, font and series tokens a brand.css may set, the shell's contrast pairs, and
 * `pnpm design:docs --adopt-default-look` — the kit's default token files taken by a copy, from a
 * kit checkout or from the upgrade's mirror, in the copy's names, with its brand.css on top.
 *
 * The look is the kit's, from `fixtures/kit-look/` (held to the kit's own files by a kit-only
 * test), never the token files of the checkout it runs in: in an app with a theme of its own those
 * are the app's, and the tooling takes a KIT's look. Every expected value is read from the fixture,
 * so a retuned default needs no edit here. The CLI runs against throwaway checkouts in the OS temp
 * directory, `--from` a throwaway kit checkout holding the fixture. No network.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { KIT_TOKENS } from '@rocketflare/kit-ui/styles/internal/tokens'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  adoptDefaultLook,
  applyBrand,
  applyHue,
  brandHue,
  hueOf,
  topLevelRules,
} from '../../src/design/brand.mjs'
import {
  checkTheme,
  contrastPairs,
  SHELL_PAIRS,
  themeTokens,
} from '../../src/design/internal/contrast.mjs'
import { applyReplacements, deriveNames } from '../../src/setup/internal/rename-lib.mjs'
import { type KitLookPath, kitLookCheckout, readKitLook } from './fixtures/kit-look'

const REPO = path.resolve(__dirname, '../../../..')
const SCRIPT = path.join(REPO, 'packages/kit-tools/bin/design-docs.mjs')
const TOKENS = 'apps/web/src/shared/theme-tokens.css'
const THEME = 'apps/web/src/ui/theme.css'
const HTML = 'apps/web/src/ui/index.html'
/** A file of the kit's look (the fixture). */
const read = (rel: KitLookPath) => readKitLook(rel)
const kit = () => ({ tokensCss: read(TOKENS), themeCss: read(THEME), indexHtml: read(HTML) })
const both = (files: { tokensCss: string; themeCss: string }) =>
  `${files.tokensCss}\n${files.themeCss}`
/** The kit's own token values, per theme. */
const kitTokens = () => {
  const t = themeTokens(both(kit()))
  return { light: t.light.tokens, dark: t.dark.tokens }
}
const KIT_HUE = brandHue(both(kit())) as number
/** An `oklch(L C H)` value turned by `delta` degrees, written as `rotateHue` writes it. */
const turned = (value: string, delta: number) =>
  value.replace(/oklch\(([\d.]+) ([\d.]+) ([\d.]+)/, (_, l, c, h) => {
    const hue = Number(((((Number(h) + delta) % 360) + 360) % 360).toFixed(2))
    return `oklch(${l} ${c} ${hue}`
  })
/** A kit token at brand hue `hue`: its offset from the kit's hue kept. */
const atHue = (value: string, hue: number) => turned(value, hue - KIT_HUE)
const failures = (files: { tokensCss: string; themeCss: string }) => {
  const themes = themeTokens(`${files.tokensCss}\n${files.themeCss}`)
  return (['light', 'dark'] as const).flatMap(kind =>
    checkTheme(themes[kind].tokens)
      .pairs.filter(p => !p.ok)
      .map(p => `${kind} ${p.fg} on ${p.bg}: ${p.ratio ?? p.problem}`)
  )
}

/** The failing pairs of the kit's token fallbacks alone over `tokensCss` (a theme.css with none). */
const fallbackFailures = (tokensCss: string) => {
  const themes = themeTokens(tokensCss)
  return (['light', 'dark'] as const).flatMap(kind => {
    const r = checkTheme(themes[kind].tokens, { ...themes[kind].root, ...KIT_TOKENS })
    return r.pairs
      .filter(p => !p.ok)
      .map(p => `${kind} ${p.fg} on ${p.bg}: ${p.ratio ?? p.problem}`)
  })
}
const EVERY_HUE = Array.from({ length: 360 }, (_, hue) => hue)

describe('one hue turns the palette', () => {
  it('keeps every contrast floor at every hue, so --colour and --brand-hue cannot pick a failing one', () => {
    const k = kit()
    const broken = EVERY_HUE.flatMap(hue => failures(applyHue(k, hue)).map(f => `${hue}°: ${f}`))
    expect(broken).toEqual([])
  })

  it('keeps every floor on the kit’s fallbacks alone at every hue: the flare keeps its gold', () => {
    // A theme.css that declares no kit token shows kit.css's fallbacks over the DaisyUI palette.
    const k = kit()
    const broken = EVERY_HUE.flatMap(hue =>
      fallbackFailures(applyHue(k, hue).tokensCss).map(f => `${hue}°: ${f}`)
    )
    expect(broken).toEqual([])
  })

  it('reads the hue from the files, never assumes it', () => {
    const k = kit()
    // The neutrals, primary and rail share one hue, read from the look's files.
    expect(kitTokens().light['--color-primary']).toMatch(new RegExp(` ${KIT_HUE}\\)$`))
    const other = (KIT_HUE + 40) % 360
    expect(brandHue(applyHue(k, other).tokensCss)).toBe(other)
    expect(hueOf('#777777')).toMatchObject({ error: expect.stringMatching(/grey/) })
    expect(hueOf('120')).toEqual({ hue: 120 })
  })

  it.each([25, 145, 300])('hue %s keeps every contrast floor', hue => {
    expect(failures(applyHue(kit(), hue))).toEqual([])
  })

  it('leaves the flare, the state colours and comments where they were', () => {
    const k = kitTokens()
    const r = applyHue(kit(), 25)
    const t = themeTokens(both(r))
    for (const kind of ['light', 'dark'] as const)
      expect(t[kind].tokens['--flare']).toBe(k[kind]['--flare'])
    expect(r.themeCss).toContain('--tone-error-surface: #ffe4e6;')
    expect(t.light.tokens['--rail-surface']).toBe(atHue(k.light['--rail-surface'], 25))
    expect(t.light.tokens['--rail-surface']).toMatch(/ 25\)$/)
    // A series off the brand hue keeps its offset from it.
    expect(t.light.tokens['--series-2']).toBe(atHue(k.light['--series-2'], 25))
    expect(t.light.tokens['--series-2']).not.toBe(k.light['--series-2'])
    expect(r.indexHtml).toContain(`<meta name="theme-color" content="${r.primary}"`)
  })
})

describe('brand.css', () => {
  it('--brand-hue turns the palette first; explicit properties land on top', () => {
    const r = applyBrand(
      kit(),
      `@theme { --brand-hue: 145; }
@plugin "daisyui/theme" { name: "x-light"; --color-accent: oklch(0.5 0.1 60); }`
    )
    const k = kitTokens()
    expect(r.hue).toEqual({ from: KIT_HUE, to: 145, rotated: expect.any(Number) })
    expect(r.unknown).toEqual([])
    expect(r.problems).toEqual([])
    expect(r.tokensCss).toContain(`--color-primary: ${atHue(k.light['--color-primary'], 145)};`)
    expect(r.tokensCss).toContain('--color-accent: oklch(0.5 0.1 60);')
    expect(r.themeCss).toContain(`--rail-active: ${atHue(k.light['--rail-active'], 145)};`)
    expect(r.warnings).toEqual([])
  })

  it('refuses a hue that is not one', () => {
    const r = applyBrand(kit(), '@theme { --brand-hue: #808080; }')
    expect(r.problems.join('\n')).toMatch(/--brand-hue: .*grey/)
    expect(r.tokensCss).toBe(read(TOKENS))
  })

  it('may set radius, depth, font and series tokens', () => {
    const r = applyBrand(
      kit(),
      `@theme {
  --font-sans: "Fraunces Variable", Georgia, serif;
  --radius-control: 4px;
  --radius-panel: 6px;
}
[data-theme="x-light"] {
  --shadow-panel: 0 1px 3px oklch(0.3 0.02 35 / 0.1);
  --series-1: oklch(0.5 0.13 30);
}`
    )
    expect(r.unknown).toEqual([])
    expect(r.tokensCss).toContain('--font-sans: "Fraunces Variable", Georgia, serif;')
    expect(r.tokensCss).toContain('--radius-control: 4px;')
    expect(r.tokensCss).toContain('--radius-panel: 6px;')
    expect(r.themeCss).toContain('--shadow-panel: 0 1px 3px oklch(0.3 0.02 35 / 0.1);')
    expect(r.themeCss).toContain('--series-1: oklch(0.5 0.13 30);')
  })

  it('a new primary without its rail and selection tones is the half-applied brand', () => {
    const r = applyBrand(
      kit(),
      '@plugin "daisyui/theme" { name: "x-light"; --color-primary: #7c3aed; }'
    )
    const said = r.warnings.join('\n')
    for (const tone of ['--rail-active', '--rail-focus-ring', '--selection-surface'])
      expect(said).toContain(`light ${tone} is still the kit's`)
  })
})

describe('the shell pairs', () => {
  it('are part of contrastPairs(), so --contrast checks them over a brand', () => {
    const pairs = contrastPairs().map(p => p.join(' '))
    for (const p of SHELL_PAIRS) expect(pairs).toContain(p.join(' '))
    expect(SHELL_PAIRS.map(p => p[0])).toEqual(
      expect.arrayContaining(['--rail-text', '--series-5', '--flare', '--rail-focus-ring'])
    )
  })
})

/** The kit's three files as a copy named `acme` has them, wearing an older look. */
function oldCopy() {
  const names = deriveNames('acme', 'Acme')
  const t = (text: string) => applyReplacements(text, names).text
  const k = kit()
  return {
    tokensCss: t(k.tokensCss)
      .replace(/--color-primary: oklch\([^)]*\)/, '--color-primary: #2563eb')
      .replace('--radius-panel: 14px;', '--radius-panel: 14px;\n  --radius-pill: 999px;'),
    themeCss: t(k.themeCss)
      .replace(/ {2}--rail-[\w-]+: [^;]+;\n/g, '')
      .replace(/--surface-app: oklch\([^)]*\);/, '--surface-app: #f4f4f5;')
      .replace(/(\[data-theme="rocketflare-light"\] \{)/, '$1\n  --app-own: #123456;')
      .concat('\n.app-own { color: var(--app-own); }\n'),
    indexHtml: t(k.indexHtml).replace(/content="#[0-9a-f]{6}"/, 'content="#2563eb"'),
  }
}

describe('adoptDefaultLook', () => {
  const defaults = () => {
    const names = deriveNames('acme', 'Acme')
    const k = kit()
    return {
      tokensCss: applyReplacements(k.tokensCss, names).text,
      themeCss: applyReplacements(k.themeCss, names).text,
      indexHtml: applyReplacements(k.indexHtml, names).text,
    }
  }

  it("takes the default tokens, keeps the app's own tokens and styles", () => {
    const k = kitTokens()
    const r = adoptDefaultLook({ current: oldCopy(), defaults: defaults() })
    expect(r.tokensCss).toContain(`--color-primary: ${k.light['--color-primary']};`)
    expect(r.tokensCss).toContain('--radius-pill: 999px;')
    expect(r.themeCss).toContain(`--rail-surface: ${k.light['--rail-surface']};`)
    expect(r.themeCss).toContain(`--surface-app: ${k.light['--surface-app']};`)
    expect(r.themeCss).toContain('--app-own: #123456;')
    expect(r.themeCss).toContain('.app-own { color: var(--app-own); }')
    expect(r.kept).toEqual(['theme-tokens.css @theme --radius-pill', 'theme.css light --app-own'])
    expect(r.missing).toEqual([])
    expect(r.indexHtml).toContain(`content="${/content="(#[0-9a-f]{6})"/.exec(read(HTML))?.[1]}"`)
    expect(failures(r)).toEqual([])
  })

  it('re-applies brand.css on top of the new defaults', () => {
    const r = adoptDefaultLook({
      current: oldCopy(),
      defaults: defaults(),
      brandCss: '@theme { --brand-hue: 25; --radius-control: 6px; }',
    })
    const k = kitTokens()
    expect(r.brand?.hue?.to).toBe(25)
    expect(r.tokensCss).toContain(`--color-primary: ${atHue(k.light['--color-primary'], 25)};`)
    expect(r.tokensCss).toContain('--radius-control: 6px;')
    expect(r.themeCss).toContain(`--rail-surface: ${atHue(k.light['--rail-surface'], 25)};`)
    expect(r.indexHtml).toContain(
      `content="${r.brand?.indexHtml?.match(/content="([^"]+)"/)?.[1]}"`
    )
    expect(failures(r)).toEqual([])
  })
})

describe("adoptDefaultLook keeps the app's rules outside the token blocks (#213)", () => {
  const defaults = () => {
    const names = deriveNames('acme', 'Acme')
    const k = kit()
    return {
      tokensCss: applyReplacements(k.tokensCss, names).text,
      themeCss: applyReplacements(k.themeCss, names).text,
      indexHtml: applyReplacements(k.indexHtml, names).text,
    }
  }
  const LOGO_RULE = '[data-brand-logo] {\n  border-radius: 22%;\n}'
  const DARK_LOGO = '[data-theme$="-dark"] [data-brand-logo] {\n  filter: invert(1);\n}'
  const MEDIA =
    '@media (prefers-reduced-motion: reduce) {\n  [data-brand-logo] { transition: none; }\n}'
  const withRules = () => {
    const old = oldCopy()
    return {
      ...old,
      tokensCss: `${old.tokensCss
        .replace(/--logo-body: [^;]+;/, '--logo-body: #112233;')
        .replace(
          /(:root \{)/,
          '$1\n  --logo-own: #445566;'
        )}\n${LOGO_RULE}\n\n${DARK_LOGO}\n\n${MEDIA}\n`,
    }
  }

  it('carries a standalone rule, a per-theme rule and an @media block, and reports each', () => {
    const r = adoptDefaultLook({ current: withRules(), defaults: defaults() })
    expect(r.tokensCss).toContain(LOGO_RULE)
    expect(r.tokensCss).toContain(DARK_LOGO)
    expect(r.tokensCss).toContain(MEDIA)
    expect(r.carried).toEqual(
      expect.arrayContaining([
        'theme-tokens.css [data-brand-logo]',
        'theme-tokens.css [data-theme$="-dark"] [data-brand-logo]',
        'theme-tokens.css @media (prefers-reduced-motion: reduce)',
      ])
    )
    expect(failures(r)).toEqual([])
  })

  it("keeps the app's :root values and adds its own, still one :root block", () => {
    const r = adoptDefaultLook({ current: withRules(), defaults: defaults() })
    const roots = topLevelRules(r.tokensCss).filter(x => x.prelude === ':root')
    expect(roots).toHaveLength(1)
    expect(roots[0].body).toContain('--logo-body: #112233;')
    expect(roots[0].body).toContain('--logo-own: #445566;')
    expect(roots[0].body).toMatch(/--logo-gold: [^;]+;/)
    expect(r.carried).toEqual(
      expect.arrayContaining([
        'theme-tokens.css :root --logo-body',
        'theme-tokens.css :root --logo-own',
      ])
    )
  })

  it('carries nothing, and changes nothing, for an app with no rules of its own', () => {
    const r = adoptDefaultLook({ current: oldCopy(), defaults: defaults() })
    expect(r.carried).toEqual([])
    expect(r.tokensCss).not.toContain('Kept from this app: its own rules')
  })

  it('running it twice gives the same file', () => {
    const once = adoptDefaultLook({ current: withRules(), defaults: defaults() })
    const twice = adoptDefaultLook({
      current: { ...withRules(), tokensCss: once.tokensCss },
      defaults: defaults(),
    })
    expect(twice.tokensCss).toBe(once.tokensCss)
  })
})

describe('topLevelRules', () => {
  it('ends a rule at its own brace, not one inside a comment, a string or a nested block', () => {
    const css = [
      '@import "x.css";',
      '/* } a comment { */',
      'a::after { content: "}"; }',
      '@media (min-width: 1px) { b { color: red; } }',
    ].join('\n')
    expect(topLevelRules(css).map(r => r.prelude)).toEqual([
      '@import "x.css"',
      'a::after',
      '@media (min-width: 1px)',
    ])
  })
})

describe('pnpm design:docs --adopt-default-look', () => {
  let root: string
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, '--root', root, ...args], { encoding: 'utf8' })
  const manifest = (kitCommit: string | null) =>
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.0.0', commit: kitCommit },
        app: { slug: 'acme', display: 'Acme', domain: 'acme.example.com' },
      })
    )

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'adopt-look-'))
    const old = oldCopy()
    write(TOKENS, old.tokensCss)
    write(THEME, old.themeCss)
    write(HTML, old.indexHtml)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  let kitDir: string
  beforeAll(() => {
    kitDir = kitLookCheckout()
  })
  afterAll(() => rmSync(kitDir, { recursive: true, force: true }))

  it("--from a kit checkout: the kit's look in the copy's names, then brand.css", () => {
    manifest(null)
    write('docs/design/brand.css', '@theme { --brand-hue: 145; }\n')
    const r = run('--adopt-default-look', '--from', kitDir)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/wrote apps\/web\/src\/shared\/theme-tokens\.css/)
    expect(r.stdout).toMatch(/kept theme\.css light --app-own/)
    const tokens = readFileSync(path.join(root, TOKENS), 'utf8')
    expect(tokens).toContain('name: "rocketflare-light";')
    expect(tokens).not.toContain('acme-light')
    const k = kitTokens()
    expect(tokens).toContain(`--color-primary: ${atHue(k.light['--color-primary'], 145)};`)
    expect(readFileSync(path.join(root, THEME), 'utf8')).toContain(
      `--rail-surface: ${atHue(k.light['--rail-surface'], 145)};`
    )
  })

  it("from the upgrade's mirror at the recorded kit commit", () => {
    const src = path.join(root, 'kit-src')
    for (const rel of [TOKENS, THEME, HTML] as const) {
      mkdirSync(path.dirname(path.join(src, rel)), { recursive: true })
      writeFileSync(path.join(src, rel), read(rel))
    }
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    git(src, 'init', '-q')
    git(src, 'add', '.')
    git(src, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'kit')
    const commit = git(src, 'rev-parse', 'HEAD').trim()
    git(root, 'clone', '-q', '--bare', src, path.join(root, '.upgrade/kit.git'))
    manifest(commit)
    const r = run('--adopt-default-look')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain(`from the kit at ${commit.slice(0, 12)}`)
    const tokens = readFileSync(path.join(root, TOKENS), 'utf8')
    expect(tokens).toContain('name: "rocketflare-light";')
    expect(tokens).toContain('--radius-pill: 999px;')
    expect(readFileSync(path.join(root, TOKENS), 'utf8')).toContain(
      `--color-primary: ${kitTokens().light['--color-primary']};`
    )
  })

  it('says why it cannot run: no mirror, or this is the kit', () => {
    manifest('abc')
    const none = run('--adopt-default-look')
    expect(none.status).toBe(2)
    expect(none.stderr).toMatch(/run `pnpm kit:upgrade` first/)
    write('.rocketflare.json', JSON.stringify({ kit: { version: '0.0.0' }, app: null }))
    const kitItself = run('--adopt-default-look')
    expect(kitItself.status).toBe(2)
    expect(kitItself.stderr).toMatch(/this is the kit/)
    expect(run('--from', REPO).stderr).toMatch(/go with --adopt-default-look/)
  })
})
