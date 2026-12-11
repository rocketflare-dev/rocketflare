/**
 * Keeping an app's own look across a release whose look added tokens, and the two traps the
 * look tooling had around it (`packages/kit-tools/src/design/brand.mjs`, `packages/kit-tools/bin/design-docs.mjs`):
 *
 * - `--add-missing-tokens`: every token of the kit's look the app lacks, derived from the app's
 *   own palette, written into its blocks, held to the contrast floors; no token the app has moves.
 * - `--adopt-default-look` names the kit's faces in `@theme`; when the app does not load them it
 *   says exactly which import and dependency to add (`fontLoading`).
 * - A newer kit's script run on a copy: `--root <copy>` works, and run from inside the copy
 *   without it the script refuses instead of quietly working on its own checkout.
 *
 * The look is the kit's, from `fixtures/kit-look/` (held to the kit's own files by a kit-only
 * test), never the token files of the checkout it runs in: in an app with a theme of its own those
 * are the app's, and the tooling takes a KIT's look. It is renamed to an `acme` copy and turned to
 * other hues; its hue and faces are read from the fixture, never assumed, so a retuned default
 * needs no edit here. The kit's script runs with `--from` a throwaway kit checkout holding that
 * fixture. No network.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  addMissingTokens,
  applyHue,
  brandHue,
  fontLoading,
  fontLoadingInputs,
  fontsourcePackage,
  hexOf,
  rotateHue,
} from '../../src/design/brand.mjs'
import { checkTheme, themeTokens } from '../../src/design/internal/contrast.mjs'
import { applyReplacements, deriveNames } from '../../src/setup/internal/rename-lib.mjs'
import { type KitLookPath, kitLookCheckout, readKitLook } from './fixtures/kit-look'

const REPO = path.resolve(__dirname, '../../../..')
const SCRIPT = path.join(REPO, 'packages/kit-tools/bin/design-docs.mjs')
const TOKENS = 'apps/web/src/shared/theme-tokens.css'
const THEME = 'apps/web/src/ui/theme.css'
const HTML = 'apps/web/src/ui/index.html'
const INDEX_CSS = 'apps/web/src/ui/index.css'
const MAIN = 'apps/web/src/ui/main.tsx'
const PKG = 'apps/web/package.json'
/** A file of the kit's look (the fixture). */
const read = (rel: KitLookPath) => readKitLook(rel)
/** A file of the checkout the test runs in. */
const checkout = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')
/** A file of the checkout, or null when it has none: what the script's font check reads. */
const checkoutIfAny = (rel: string) => (existsSync(path.join(REPO, rel)) ? checkout(rel) : null)
const names = deriveNames('acme', 'Acme')
const acme = (text: string) => applyReplacements(text, names).text
/** The kit's look, in the copy's names. */
const defaults = () => ({ tokensCss: acme(read(TOKENS)), themeCss: acme(read(THEME)) })
/** The hue the kit's look sits on, read from its files. */
const LOOK_HUE = brandHue(`${read(TOKENS)}\n${read(THEME)}`) as number

/** The tokens the 0.45 look introduced, which an older copy's blocks do not have. */
const NEW_LOOK =
  /^ {2}--(?:rail-[\w-]+|series-\d|flare|selection-[\w-]+|surface-bubble|shadow-[\w-]+|radius-(?:control|panel|popover)|font-[\w-]+): [^;]+;[^\n]*\n/gm

/**
 * A copy that kept a look of its own: the kit's files turned to `hue`, its primary (and the focus
 * ring) set to `primary`, every token of the newer look removed. `hex` writes each colour as hex,
 * as a copy from before the oklch look has them.
 */
function keeper(hue: number, primary: string, { hex = false } = {}) {
  const turned = applyHue(defaults(), hue)
  const strip = (css: string) => {
    let out = css
      .replace(NEW_LOOK, '')
      .replace(/--color-primary: oklch\([^)]*\)/, `--color-primary: ${primary}`)
      .replace(/--focus-ring: oklch\([^)]*\)/, `--focus-ring: ${primary}`)
    if (hex)
      out = out.replace(
        /(--[\w-]+:\s*)(oklch\([^)/]*\))(\s*;)/g,
        (_, a, c, b) => `${a}${hexOf(c)}${b}`
      )
    return out
  }
  return { tokensCss: strip(turned.tokensCss), themeCss: strip(turned.themeCss) }
}

const tokensOf = (files: { tokensCss: string; themeCss: string }) =>
  themeTokens(`${files.tokensCss}\n${files.themeCss}`)
const failures = (files: { tokensCss: string; themeCss: string }) => {
  const t = tokensOf(files)
  return (['light', 'dark'] as const).flatMap(kind => {
    const r = checkTheme(t[kind].tokens)
    return [
      ...r.pairs.filter(p => !p.ok).map(p => `${kind} ${p.fg} on ${p.bg}: ${p.ratio ?? p.problem}`),
      ...r.equal.filter(e => !e.ok).map(e => `${kind} ${e.a} != ${e.b}`),
    ]
  })
}
/** Every `--x: v` of the files' blocks, per theme, plus `@theme`. */
const everyToken = (files: { tokensCss: string; themeCss: string }) => {
  const t = tokensOf(files)
  const theme = /@theme\s*\{([^}]*)\}/.exec(files.tokensCss.replace(/\/\*[\s\S]*?\*\//g, ''))?.[1]
  const decl = Object.fromEntries(
    [...(theme ?? '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()])
  )
  return { theme: decl, light: t.light.tokens, dark: t.dark.tokens }
}

const PALETTES: Array<[number, string, { hex?: boolean }]> = [
  [255, '#1d4ed8', {}],
  [290, '#6d28d9', {}],
  [180, '#0f766e', {}],
  [150, '#166534', { hex: true }],
  [10, '#be123c', { hex: true }],
]

describe('addMissingTokens', () => {
  it.each(PALETTES)(
    'hue %s, primary %s: every added token passes every contrast pair',
    (hue, primary, o) => {
      const current = keeper(hue, primary, o)
      expect(failures(current).filter(f => !/not defined/.test(f))).toEqual([])
      const r = addMissingTokens({ current, defaults: defaults() })
      expect(r.failing).toEqual([])
      expect(failures(r)).toEqual([])
    }
  )

  it.each(PALETTES)('hue %s: changes no token the app has', (hue, primary, o) => {
    const current = keeper(hue, primary, o)
    const before = everyToken(current)
    const after = everyToken(addMissingTokens({ current, defaults: defaults() }))
    for (const kind of ['theme', 'light', 'dark'] as const)
      for (const [prop, value] of Object.entries(before[kind]))
        expect(after[kind][prop], `${kind} ${prop}`).toBe(value)
  })

  it('adds every token of the look the app lacks, in the block the kit keeps it in', () => {
    const current = keeper(255, '#1d4ed8')
    const r = addMissingTokens({ current, defaults: defaults() })
    const kit = everyToken(defaults())
    const app = everyToken(current)
    const expected = (['theme', 'light', 'dark'] as const).flatMap(kind =>
      Object.keys(kit[kind])
        .filter(p => !(p in app[kind]))
        .map(p => `${kind} ${p}`)
    )
    const fontFaces = ['theme --font-sans', 'theme --font-mono']
    expect(r.added.map(a => `${a.kind} ${a.prop}`).sort()).toEqual(
      expected.filter(e => !fontFaces.includes(e)).sort()
    )
    expect(r.added.find(a => a.prop === '--rail-surface')).toMatchObject({
      file: 'theme.css',
      kind: 'light',
    })
    expect(r.added.find(a => a.prop === '--radius-control')).toMatchObject({
      file: 'theme-tokens.css',
      kind: 'theme',
    })
    expect(r.missing).toEqual([])
    expect(everyToken(r).light['--series-3']).toBeDefined()
  })

  it("derives the values from the app's palette, not the kit's", () => {
    const current = keeper(255, '#1d4ed8')
    const r = addMissingTokens({ current, defaults: defaults() })
    const added = Object.fromEntries(r.added.map(a => [`${a.kind} ${a.prop}`, a.value]))
    // A token the kit holds equal to the primary is the app's primary, verbatim.
    expect(added['light --rail-active']).toBe('#1d4ed8')
    expect(added['theme --radius-control']).toBe(everyToken(current).light['--radius-field'])
    // The rail and the selection sit on the app's hue (255), not the look's own.
    expect(added['light --rail-surface']).toMatch(/ 255\)$/)
    expect(added['dark --selection-surface']).toMatch(/ 255\)$/)
    // A series off the brand hue keeps its offset from it.
    const kit = everyToken(defaults()).light
    const hue = (v: string) => Number(/ ([\d.]+)\)$/.exec(v)?.[1])
    const offset = (h: number) => (((h % 360) + 540) % 360) - 180
    expect(offset(hue(added['light --series-2']) - 255)).toBeCloseTo(
      offset(hue(kit['--series-2']) - LOOK_HUE),
      0
    )
    // The flare keeps its own hue; a shadow is turned to the app's hue.
    expect(added['light --flare']).toBe(kit['--flare'])
    expect(added['light --shadow-panel']).toBe(
      rotateHue(`--shadow-panel: ${kit['--shadow-panel']};`, 255 - LOOK_HUE).css.slice(16, -1)
    )
  })

  it("leaves the kit's face out: the app's font stays as it renders", () => {
    const r = addMissingTokens({ current: keeper(255, '#1d4ed8'), defaults: defaults() })
    expect(r.skipped.join('\n')).toMatch(/--font-sans/)
    expect(r.tokensCss).not.toContain('IBM Plex Sans')
    expect(r.added.find(a => a.prop === '--font-heading')?.value).toBe('var(--font-sans)')
  })

  it('moves a derived value until its pair passes: the flare on a bright rail', () => {
    const current = keeper(255, '#1d4ed8')
    current.themeCss = current.themeCss.replace(
      /(\[data-theme="rocketflare-light"\] \{)/,
      `$1
  --rail-surface: #2563eb;
  --rail-border: #3b82f6;
  --rail-text: #ffffff;
  --rail-text-muted: #f1f5f9;
  --rail-hover: #1d4ed8;
  --rail-active: #1e3a8a;
  --rail-active-text: #ffffff;
  --rail-focus-ring: #fde68a;`
    )
    const kitFlare = everyToken(defaults()).light['--flare']
    const failsAsKit = checkTheme({
      ...everyToken(current).light,
      '--flare': kitFlare,
    }).pairs.find(p => p.fg === '--flare')
    expect(failsAsKit?.ok).toBe(false)
    const r = addMissingTokens({ current, defaults: defaults() })
    const flare = r.added.find(a => a.kind === 'light' && a.prop === '--flare')
    expect(flare?.adjusted).toBe(true)
    expect(everyToken(r).light['--rail-surface']).toBe('#2563eb')
    expect(failures(r)).toEqual([])
  })

  it('reports a pair it cannot pass, against a token of the app that fails already', () => {
    // A light primary too pale for the panel: no new chat-bubble surface can carry it either.
    const r = addMissingTokens({ current: keeper(60, '#ca8a04'), defaults: defaults() })
    expect(r.failing.join('\n')).toMatch(/--color-primary #ca8a04 on --surface-bubble/)
  })

  it('running it twice adds nothing the second time', () => {
    const once = addMissingTokens({ current: keeper(180, '#0f766e'), defaults: defaults() })
    const twice = addMissingTokens({ current: once, defaults: defaults() })
    expect(twice.added).toEqual([])
    expect(twice.tokensCss).toBe(once.tokensCss)
    expect(twice.themeCss).toBe(once.themeCss)
  })
})

describe('fontLoading', () => {
  const theme = (sans: string) => `@theme {\n  --font-sans: ${sans};\n}\n`
  const pkg = (deps: Record<string, string>) => JSON.stringify({ dependencies: deps })
  // A look's files as the kit ships them: its face imported in main.tsx, its package declared.
  const kit = {
    mainTsx: "import '@fontsource-variable/ibm-plex-sans'\n",
    packageJson: pkg({ '@fontsource-variable/ibm-plex-sans': '^5.2.8' }),
  }

  it("names the look's package and version for the look's own face", () => {
    const [plex] = fontLoading({
      tokensCss: theme('"IBM Plex Sans Variable", ui-sans-serif, sans-serif'),
      mainTsx: "import '@fontsource/inter'\n",
      packageJson: pkg({ '@fontsource/inter': '^5.0.0' }),
      kit,
    })
    expect(plex).toMatchObject({
      family: 'IBM Plex Sans Variable',
      pkg: '@fontsource-variable/ibm-plex-sans',
      version: '^5.2.8',
      imported: false,
      declared: false,
      loaded: false,
    })
  })

  it("is satisfied by the checkout's own files, a stylesheet link or an @font-face", () => {
    // Whatever faces this checkout's look names, its own files load each one, read as the script
    // reads them (`fontLoadingInputs`: a face the app self-hosts in ui/index.css included).
    const own = fontLoading(fontLoadingInputs(checkoutIfAny))
    expect(own.filter(f => !f.loaded && !(f.imported && f.declared))).toEqual([])
    expect(
      fontLoading({
        tokensCss: theme('"Fraunces", Georgia, serif'),
        indexHtml: '<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@400">',
      })[0].loaded
    ).toBe(true)
    expect(
      fontLoading({
        tokensCss: theme('"Acme Grotesk", sans-serif'),
        stylesCss: '@font-face { font-family: "Acme Grotesk"; src: local("x"); }',
      })[0].loaded
    ).toBe(true)
  })

  it("reads ui/index.css, where an app's own @font-face goes", () => {
    const files: Record<string, string> = {
      [TOKENS]: theme('"Acme Grotesk", Montserrat, sans-serif'),
      [INDEX_CSS]:
        '@font-face {\n  font-family: "Acme Grotesk";\n  src: url("/fonts/acme.woff2") format("woff2");\n}\n',
    }
    const [face] = fontLoading(fontLoadingInputs(rel => files[rel] ?? null))
    expect(face).toMatchObject({ family: 'Acme Grotesk', loaded: true })
    delete files[INDEX_CSS]
    expect(fontLoading(fontLoadingInputs(rel => files[rel] ?? null))[0]?.loaded).toBe(false)
  })

  it('ignores system faces and guesses a package for any other family', () => {
    expect(fontLoading({ tokensCss: theme('ui-sans-serif, system-ui, sans-serif') })).toEqual([])
    expect(fontsourcePackage('Inter')).toBe('@fontsource/inter')
    expect(fontsourcePackage('Fraunces Variable')).toBe('@fontsource-variable/fraunces')
  })
})

describe('pnpm design:docs, run on a copy', () => {
  let root: string
  let kitDir: string
  beforeAll(() => {
    kitDir = kitLookCheckout()
  })
  afterAll(() => rmSync(kitDir, { recursive: true, force: true }))
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  const at = (rel: string) => readFileSync(path.join(root, rel), 'utf8')
  const node = (args: string[], cwd = REPO) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', cwd })
  const run = (...args: string[]) => node(['--root', root, ...args])

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'keep-look-'))
    const k = keeper(255, '#1d4ed8')
    write(TOKENS, k.tokensCss.replace(/(@theme \{)/, '$1\n  --font-sans: "Inter", sans-serif;'))
    write(THEME, k.themeCss)
    write(HTML, acme(read(HTML)))
    write(
      MAIN,
      read(MAIN).replace(/import '@fontsource-variable[^\n]*\n/g, "import '@fontsource/inter'\n")
    )
    write(
      PKG,
      JSON.stringify({ name: '@acme/web', dependencies: { '@fontsource/inter': '^5.0.0' } })
    )
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.0.0', commit: null },
        app: { slug: 'acme', display: 'Acme', domain: 'acme.example.com' },
      })
    )
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('--add-missing-tokens prints each token it added and writes them; nothing the second time', () => {
    const before = everyToken({ tokensCss: at(TOKENS), themeCss: at(THEME) })
    const r = run('--add-missing-tokens', '--from', kitDir)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/^added theme\.css light --rail-surface: oklch\([^)]+\)/m)
    expect(r.stdout).toMatch(/^added theme-tokens\.css @theme --radius-control: /m)
    expect(r.stdout).toMatch(
      /^added theme\.css light --rail-active: #1d4ed8 \(from your --color-primary\)$/m
    )
    expect(r.stdout).toMatch(/wrote apps\/web\/src\/ui\/theme\.css/)
    // The app loads its own face, Inter, and keeps it: no font warning.
    expect(r.stderr).toBe('')
    const after = everyToken({ tokensCss: at(TOKENS), themeCss: at(THEME) })
    for (const kind of ['theme', 'light', 'dark'] as const)
      for (const [prop, value] of Object.entries(before[kind]))
        expect(after[kind][prop]).toBe(value)
    expect(failures({ tokensCss: at(TOKENS), themeCss: at(THEME) })).toEqual([])
    const again = run('--add-missing-tokens', '--from', kitDir)
    expect(again.status, again.stderr).toBe(0)
    expect(again.stdout).toMatch(/Nothing to add/)
  })

  it('--add-missing-tokens writes nothing, and exits 1, when a pair cannot pass', () => {
    const k = keeper(60, '#ca8a04')
    write(TOKENS, k.tokensCss)
    write(THEME, k.themeCss)
    const r = run('--add-missing-tokens', '--from', kitDir)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/Wrote nothing/)
    expect(at(TOKENS)).toBe(k.tokensCss)
    expect(at(THEME)).toBe(k.themeCss)
  })

  it("--adopt-default-look says which of the look's faces the app does not load, and how", () => {
    // The look's faces the kit loads by a package import (IBM Plex Sans and JetBrains Mono),
    // less the one the copy loads already.
    const faces = fontLoading({
      tokensCss: read(TOKENS),
      mainTsx: read(MAIN),
      packageJson: read(PKG),
      kit: { mainTsx: read(MAIN), packageJson: read(PKG) },
    }).filter(f => f.imported && f.version && f.pkg !== '@fontsource/inter')
    const r = run('--adopt-default-look', '--from', kitDir)
    expect(r.status, r.stderr).toBe(0)
    for (const f of faces) {
      expect(r.stderr).toContain(`"${f.family}", which this app does not load`)
      expect(r.stderr).toContain(`add to ${MAIN}:  import '${f.pkg}'`)
      expect(r.stderr).toContain(`pnpm --filter ./apps/web add ${f.pkg}@${f.version}`)
    }
    if (faces.length === 0) expect(r.stderr).not.toMatch(/does not load/)
    // With the kit's imports and dependencies in place, it says nothing.
    write(MAIN, read(MAIN))
    write(PKG, read(PKG))
    const quiet = run('--adopt-default-look', '--from', kitDir)
    expect(quiet.stderr).not.toMatch(/does not load/)
  })

  it('takes a face the app self-hosts with @font-face in ui/index.css as loaded', () => {
    write(TOKENS, at(TOKENS).replace('"Inter", sans-serif', '"Acme Grotesk", sans-serif'))
    const r = run('--add-missing-tokens', '--from', kitDir)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr).toContain('"Acme Grotesk", which this app does not load')
    write(
      INDEX_CSS,
      '@font-face {\n  font-family: "Acme Grotesk";\n  src: url("/fonts/acme.woff2");\n}\n'
    )
    const loaded = run('--add-missing-tokens', '--from', kitDir)
    expect(loaded.status, loaded.stderr).toBe(0)
    expect(loaded.stderr).not.toMatch(/Acme Grotesk/)
  })

  it("the kit's script, run from inside a copy without --root, refuses and names the flag", () => {
    const before = at(THEME)
    const r = node(['--add-missing-tokens', '--from', kitDir], root)
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/run from inside .*keep-look-.*: without --root it works on/)
    expect(r.stderr).toMatch(/Pass --root \S*keep-look-/)
    expect(at(THEME)).toBe(before)
  })

  it('--from naming the checkout being worked on is refused, not a silent no-op', () => {
    const r = node(['--adopt-default-look', '--from', REPO])
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/is the checkout being worked on/)
  })

  it('says where the defaults come from when this script is not the copy’s', () => {
    const r = run('--add-missing-tokens')
    expect(r.stdout).toMatch(/note: the defaults come from .*'s own record/)
  })
})
